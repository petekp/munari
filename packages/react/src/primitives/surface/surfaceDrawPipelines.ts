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
import { type DrawnObject, isDrawnObject } from './surfaceCompileBuild'
import { bakeObjectKey } from './surfacePipelineKey'
import { buildWithBuildsInFlight, warnWhilePending } from './surfacePipelineBuilds'

// A scene whose pipelines change this often is animating a shader. Waiting for
// each version would never draw it, so it draws as three builds it, blocking.
// By judgment, unmeasured.
const CHURN_CHANGES = 3
const CHURN_WINDOW_MS = 1000

/** A compileAsync of the pipelines a render of `scene` now would build. */
function compileForDraw(renderer: WebGPURenderer, scene: THREE.Object3D, camera: THREE.Camera, targetScene: THREE.Scene | null = null): Promise<void> {
  // compileAsync reads the target's formats from its render context, which
  // only a draw or initRenderTarget fills in, and takes depth and stencil
  // from the renderer where a draw into a target takes the target's.
  const target = renderer.getRenderTarget()
  // Each warning arm repeats the compile so that a production bundle folds
  // to the bare compile (`warnWhilePending`).
  if (!target) return buildWithBuildsInFlight(renderer, process.env.NODE_ENV !== 'production' ? warnWhilePending(scene, () => renderer.compileAsync(scene, camera, targetScene)) : () => renderer.compileAsync(scene, camera, targetScene))
  renderer.initRenderTarget(target)
  const { depth, stencil } = renderer
  renderer.depth = target.depthBuffer
  renderer.stencil = target.stencilBuffer
  try {
    return buildWithBuildsInFlight(renderer, process.env.NODE_ENV !== 'production' ? warnWhilePending(scene, () => renderer.compileAsync(scene, camera, targetScene)) : () => renderer.compileAsync(scene, camera, targetScene))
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
  const objects: DrawnObject[] = []
  scene.traverseVisible((object) => {
    if (isDrawnObject(object) && object.layers.test(camera.layers)) objects.push(object)
  })
  const builds: Promise<void>[] = []
  const { background, backgroundNode } = scene
  if (background || backgroundNode) builds.push(compileForDraw(renderer, process.env.NODE_ENV !== 'production' ? Object.assign(new THREE.Group(), { name: 'scene background' }) : new THREE.Group(), camera, scene))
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

/** The visible lights and drawn objects of `scene` in traversal order, each object as `objectKey` names it. */
function sceneObjectsKey(scene: THREE.Object3D, objectKey: (object: DrawnObject, materials: readonly THREE.Material[]) => string): string {
  let key = ''
  scene.traverseVisible((object) => {
    if (object instanceof THREE.Light) key += ` l${object.id}${object.castShadow ? 's' : ''}`
    else if (isDrawnObject(object)) key += ` ${objectKey(object, Array.isArray(object.material) ? object.material : [object.material])}`
  })
  return key
}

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
export function bakeRenderKey(renderer: WebGPURenderer, scene: THREE.Object3D, target: THREE.RenderTarget | null): string {
  const output = target === null || target === renderer.getOutputRenderTarget()
  let key = output ? `${target ? target.texture.uuid : 'screen'} ${renderer.toneMapping} ${renderer.outputColorSpace}` : target.texture.uuid
  if (scene instanceof THREE.Scene) {
    key += ` ${scene.environment?.uuid ?? '-'} ${scene.fog ? scene.fog.constructor.name : '-'}`
    // three draws a scene's backgroundNode in place of its background (Nodes.js getBackgroundNode).
    if (scene.backgroundNode) key += ` n${scene.backgroundNode.id}`
    else key += scene.background ? (scene.background instanceof THREE.Texture ? scene.background.uuid : 'b') : '-'
  }
  // three neither draws nor compiles a hidden material, so one shown later needs a key of its own.
  return key + sceneObjectsKey(scene, (object, materials) => materials.map((material) => (material.visible ? bakeObjectKey(object, material) : '-')).join(';'))
}

interface RehearsalOutput {
  screen: OutputSettings | null
}

/**
 * Builds every pipeline `draw` needs without blocking, and resolves when they
 * are ready. It runs `draw` once without drawing, so `draw` must be safe to
 * repeat. Until it resolves, dispose nothing `draw` made and draw nothing to
 * the screen. Rejects with the first failed build. On the WebGL 2 fallback it
 * builds nothing.
 */
export async function prebuildPipelines(renderer: WebGPURenderer, draw: () => void): Promise<void> {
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
    const key = `${bakeRenderKey(renderer, scene, renderer.getRenderTarget())} @${camera.layers.mask}`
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
  return key + sceneObjectsKey(scene, (object, materials) => `${object.id}/${object.geometry.id}:${materials.map((material) => material.uuid + '.' + material.version).join(',')}`)
}

export interface DrawPipelineWait {
  /**
   * Runs one frame's draws. Inside it, a render of a scene whose pipelines are
   * not built is skipped, and the builds start. Returns true when no render was
   * skipped. After a skipped one, a WebGPU canvas has no picture to read this
   * frame.
   */
  draw(render: () => void): boolean
  /** Renders the last frame skipped, and builds still running. */
  building(): number
  dispose(): void
}

/**
 * Skips a scene's render until its pipelines are built, on a renderer outside
 * `SurfaceCanvas`. `invalidate` runs when a build finishes. A scene that keeps
 * changing draws at once, and can block a frame, as can one whose build failed.
 * Renders outside `draw` are never skipped.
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
