// Draw pipelines outside SurfaceCanvas — bakes built ahead, and a wait for
// renderers of their own.
//
// The law: no frame waits on a blocking pipeline build (decisions.md #81). A
// bake drawn once with something missing would keep the gap for good, so it
// is built ahead with `prebuildPipelines`. A renderer that draws to the
// screen skips each render whose pipelines are not built
// (`waitForDrawPipelines`).
//
// Ownership: renderers SurfaceCanvas does not own. The canvas hold is
// surfaceCompile.ts's.

import * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { isDevelopmentRuntime } from '../../lib/developmentRuntime'
import { type OutputSettings, createOutputRest } from './surfaceOutputRest'
import { CHURN_CHANGES, CHURN_WINDOW_MS } from './surfaceHold'
import { bakeObjectKey } from './surfacePipelineKey'
import { buildWithBuildsInFlight } from './surfacePipelineBuilds'

/** A compileAsync of the pipelines a render of `scene` now would build. */
function compileForDraw(renderer: WebGPURenderer, scene: THREE.Object3D, camera: THREE.Camera, targetScene: THREE.Scene | null = null): Promise<void> {
  // compileAsync reads the target's formats from its render context, which
  // only a draw or initRenderTarget fills in, and takes depth and stencil
  // from the renderer where a draw into a target takes the target's.
  const target = renderer.getRenderTarget()
  if (!target) return buildWithBuildsInFlight(renderer, () => renderer.compileAsync(scene, camera, targetScene))
  renderer.initRenderTarget(target)
  const { depth, stencil } = renderer
  renderer.depth = target.depthBuffer
  renderer.stencil = target.stencilBuffer
  try {
    return buildWithBuildsInFlight(renderer, () => renderer.compileAsync(scene, camera, targetScene))
  } finally {
    renderer.depth = depth
    renderer.stencil = stencil
  }
}

/**
 * compileForDraw for each object of `scene` on its own, all started now.
 * With `culled` false every visible object is built, wherever the camera
 * looks: a PMREM bake renders its six faces with one camera that three moves
 * between them (PMREMGenerator.js:47, :514-546), so a dry run culled to the
 * first face left the other faces' objects to build at the first bake.
 * three makes a compile's render objects one at a time, awaiting each build,
 * and keys each by `renderer.contextNode` as it stands then. A render
 * pipeline sets its context node only for its draw, so in a compile of the
 * whole scene only the first object was keyed by it: on Light the others
 * were built again at the draw, five pipelines with the blocking call (m2,
 * 2026-11-27). A scene background would take that first place, so it is
 * compiled apart.
 */
function compileEachForDraw(renderer: WebGPURenderer, scene: THREE.Object3D, camera: THREE.Camera, culled = true): Promise<void> {
  if (!(scene instanceof THREE.Scene)) return culled ? compileForDraw(renderer, scene, camera) : withoutCulling(scene, () => compileForDraw(renderer, scene, camera))
  const objects: (THREE.Mesh | THREE.Points | THREE.Line | THREE.Sprite)[] = []
  scene.traverseVisible((object) => {
    if ((object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Line || object instanceof THREE.Sprite) && object.layers.test(camera.layers)) objects.push(object)
  })
  const builds: Promise<void>[] = []
  const { background, backgroundNode } = scene
  if (background || backgroundNode) builds.push(compileForDraw(renderer, new THREE.Group(), camera, scene))
  scene.background = null
  scene.backgroundNode = null
  try {
    for (const object of objects) {
      // Each child is compiled on its own.
      const children = object.children.filter((child) => child.visible)
      for (const child of children) child.visible = false
      // A material array is compiled one material at a time, under its
      // draw's render objects, which three keys by object and material.
      const { material } = object
      try {
        for (const one of Array.isArray(material) ? material : [material]) {
          object.material = one
          builds.push(culled ? compileForDraw(renderer, object, camera, scene) : withoutCulling(object, () => compileForDraw(renderer, object, camera, scene)))
        }
      } finally {
        object.material = material
        for (const child of children) child.visible = true
      }
    }
  } finally {
    scene.background = background
    scene.backgroundNode = backgroundNode
  }
  return Promise.allSettled(builds).then(throwFirstFailure)
}

/**
 * Run `compile` with frustum culling off for `object` and its visible
 * descendants. three projects a compile's objects before its first await
 * (Renderer.js compileAsync), so the flags are back before anything else runs.
 */
function withoutCulling<T>(object: THREE.Object3D, compile: () => T): T {
  const culled: THREE.Object3D[] = []
  object.traverseVisible((each) => {
    if (each.frustumCulled) culled.push(each)
  })
  for (const each of culled) each.frustumCulled = false
  try {
    return compile()
  } finally {
    for (const each of culled) each.frustumCulled = true
  }
}

/** What three builds an object drawn with one of its materials under: `bakeObjectKey` (surfacePipelineKey.ts). */
export type BakeObjectKey = (object: THREE.Object3D, material: THREE.Material) => string

/**
 * What a render of `scene` into `target` would build node graphs for, as one
 * string. A PMREM bake draws each level with its own mesh and material, whose
 * builds are the same, so objects are keyed by content. three keys a node
 * build by the render target it draws into, so the target is keyed by
 * identity. three applies the renderer's tone mapping and output colour
 * space only to its output target (Renderer.js `currentToneMapping`), so
 * they key only a render there; a bake keyed while canvas builds have
 * moved the renderer's output settings (surfaceOutputRest.ts) keys the same.
 */
export function bakeRenderKey(renderer: WebGPURenderer, scene: THREE.Object3D, objectKey: BakeObjectKey, target: THREE.RenderTarget | null): string {
  const output = target === null || target === renderer.getOutputRenderTarget()
  let key = output ? `${target ? target.texture.uuid : 'screen'} ${renderer.toneMapping} ${renderer.outputColorSpace}` : target.texture.uuid
  if (scene instanceof THREE.Scene) {
    key += ` ${scene.environment?.uuid ?? '-'} ${scene.fog ? scene.fog.constructor.name : '-'}`
    // three draws a scene's backgroundNode in place of its background (Nodes.js getBackgroundNode).
    if (scene.backgroundNode) key += ` n${scene.backgroundNode.id}`
    else key += scene.background ? (scene.background instanceof THREE.Texture ? scene.background.uuid : 'b') : '-'
  }
  scene.traverseVisible((object) => {
    if (object instanceof THREE.Light) {
      key += ` l${object.id}${object.castShadow ? 's' : ''}`
      return
    }
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Line || object instanceof THREE.Sprite)) return
    const materials: THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material]
    // three neither draws nor compiles a hidden material, so one shown later needs a key of its own.
    key += ` ${materials.map((material) => (material.visible ? objectKey(object, material) : '-')).join(';')}`
  })
  return key
}

/**
 * Build ahead, asynchronously, every pipeline `draw` would build: `draw`
 * runs once with each of the renderer's renders replaced by a
 * `compileAsync` of each visible object under the same target, with frustum
 * culling off, and its clears skipped. Resolves once those builds finish, so
 * `draw` run again for real builds nothing that blocks. Rejects with the
 * first build's failure, once every build has settled. `draw` must be repeatable, as a PMREM bake on
 * the same generator is. The builds read the dry run's render targets after
 * it returns, so dispose what it made only once this resolves. three reads
 * the output settings when it builds, after the dry run, so the renderer
 * keeps those of the dry run's last screen render until this resolves; draw
 * nothing to the screen meanwhile. Nothing is built ahead on the WebGL 2
 * fallback.
 */
export function prebuildPipelines(renderer: WebGPURenderer, draw: () => void): Promise<void> {
  return prebuildPipelinesKeyed(renderer, draw, bakeObjectKey)
}

interface RehearsalOutput {
  screen: OutputSettings | null
}

/**
 * `prebuildPipelines` with the object key handed in, for the finish rig:
 * finishLoader.tsx imports the key and hands it over, which keeps the key in
 * the page's eager chunk.
 */
export async function prebuildPipelinesKeyed(renderer: WebGPURenderer, draw: () => void, objectKey: BakeObjectKey): Promise<void> {
  await renderer.init()
  if (!('device' in renderer.backend)) return
  const builds: Promise<void>[] = []
  const { render, clear } = renderer
  const rehearsal: RehearsalOutput = { screen: null }
  // three caches a node build only once its build finishes, so renders
  // with equal keys compiled together each build in full: a PMREM bake's 40
  // renders of one material cost 85 ms of main thread against three's own
  // 15 ms (m2, 2026-11-27). One compile per key builds what all of them draw.
  const compiled = new Set<string>()
  renderer.render = (scene, camera) => {
    if (renderer.isOutputTarget) {
      rehearsal.screen = { toneMapping: renderer.toneMapping, outputColorSpace: renderer.outputColorSpace }
    }
    // The render this replaces would update the world matrices; the key
    // reads object state, and a build copies nothing it has not seen.
    if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld()
    if (!camera.parent && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld()
    // With culling off the camera changes nothing a render builds but which
    // layers it sees.
    const key = `${bakeRenderKey(renderer, scene, objectKey, renderer.getRenderTarget())} @${camera.layers.mask}`
    if (compiled.has(key)) return
    compiled.add(key)
    builds.push(compileEachForDraw(renderer, scene, camera, false))
  }
  renderer.clear = () => {}
  let thrown: { readonly cause: unknown } | null = null
  try {
    draw()
  } catch (cause) {
    thrown = { cause }
  } finally {
    renderer.render = render
    renderer.clear = clear
  }
  // The builds started before the throw read what the dry run made, which the caller frees once this settles.
  if (thrown) {
    await Promise.allSettled(builds)
    throw thrown.cause
  }
  const { screen } = rehearsal
  // Three's offscreen pipeline keys use the render target. Restoring screen
  // settings here can put back values borrowed by a canvas build that ended meanwhile.
  if (screen === null) {
    throwFirstFailure(await Promise.allSettled(builds))
    return
  }
  const own: OutputSettings = { toneMapping: renderer.toneMapping, outputColorSpace: renderer.outputColorSpace }
  renderer.toneMapping = screen.toneMapping
  renderer.outputColorSpace = screen.outputColorSpace
  let settled: PromiseSettledResult<void>[]
  try {
    settled = await Promise.allSettled(builds)
  } finally {
    renderer.toneMapping = own.toneMapping
    renderer.outputColorSpace = own.outputColorSpace
  }
  throwFirstFailure(settled)
}

/** A failed build is reported only after its siblings settle, so the caller frees nothing they still read. */
function throwFirstFailure(settled: readonly PromiseSettledResult<void>[]): void {
  for (const result of settled) if (result.status === 'rejected') throw result.reason
}

/** What a render of `scene` would build pipelines for, as one string. */
function drawKey(renderer: WebGPURenderer, scene: THREE.Object3D): string {
  const target = renderer.getRenderTarget()
  let key = target ? `${target.texture.format}.${target.texture.type}.${target.samples}.${target.depthBuffer}` : 'screen'
  key += ` ${renderer.toneMapping} ${renderer.outputColorSpace}`
  if (scene instanceof THREE.Scene) key += ` ${scene.environment?.uuid ?? '-'} ${scene.fog ? scene.fog.constructor.name : '-'}`
  scene.traverseVisible((object) => {
    if (object instanceof THREE.Light) {
      key += ` l${object.id}${object.castShadow ? 's' : ''}`
      return
    }
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Line || object instanceof THREE.Sprite)) return
    const materials: THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material]
    key += ` ${object.id}/${object.geometry.id}:${materials.map((material) => material.uuid + '.' + material.version).join(',')}`
  })
  return key
}

export interface DrawPipelineWait {
  /**
   * Run one frame's draws. Inside it, a render of a scene whose pipelines
   * are not built is skipped, so the canvas or target keeps what it last
   * showed, and the builds start. True when no render was skipped: a
   * skipped render leaves a WebGPU canvas with no texture to read this frame.
   */
  draw(render: () => void): boolean
  /** Renders the last frame skipped, and builds still running. */
  building(): number
  dispose(): void
}

/**
 * Skip, on a renderer outside SurfaceCanvas, each render whose
 * pipelines are not built until they are, so no frame waits on a blocking
 * build. A scene's render is skipped whole, which suits a renderer whose
 * scenes change seldom; SurfaceCanvas holds objects one by one instead.
 * `invalidate` runs when a build finishes. Renders outside `draw`, such as
 * a bake whose result is kept, are never skipped.
 */
export function waitForDrawPipelines(renderer: WebGPURenderer, invalidate: () => void): DrawPipelineWait {
  interface SceneDraw {
    readonly key: string
    built: boolean
    readonly changes: number[]
  }
  const rest = createOutputRest(renderer)
  const draws = new WeakMap<THREE.Object3D, SceneDraw>()
  const { render } = renderer
  let drawing = false
  let held = 0
  renderer.render = (scene, camera) => {
    if (!drawing || !('device' in renderer.backend)) return render.call(renderer, scene, camera)
    const key = drawKey(renderer, scene)
    let entry = draws.get(scene)
    if (entry?.key !== key) {
      const now = performance.now()
      const changes = (entry?.changes ?? []).filter((time) => now - time < CHURN_WINDOW_MS)
      changes.push(now)
      // A scene that changes this often draws as it is, as a held object does.
      const churning = changes.length >= CHURN_CHANGES
      const next: SceneDraw = { key, built: churning, changes }
      draws.set(scene, next)
      entry = next
      if (!churning) {
        rest.started()
        void compileEachForDraw(renderer, scene, camera)
          .catch((error) => {
            if (isDevelopmentRuntime()) console.error('[munari] a pipeline could not be built before its first draw, so it draws as three builds it.', error)
          })
          .finally(() => {
            next.built = true
            rest.settled()
            invalidate()
          })
      }
    }
    if (entry.built) return render.call(renderer, scene, camera)
    held++
  }
  return {
    draw(frame) {
      drawing = true
      held = 0
      try {
        rest.draw(frame)
      } finally {
        drawing = false
      }
      return held === 0
    },
    building: () => held + rest.pending(),
    dispose() {
      renderer.render = render
      rest.dispose()
    },
  }
}
