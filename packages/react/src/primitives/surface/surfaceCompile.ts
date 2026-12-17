// Surface compile — the render pipelines of everything a SurfaceCanvas draws,
// built asynchronously before the draw that needs them.
//
// The law: an object stays out of three's render path until every pipeline
// it will draw with has been built with `createRenderPipelineAsync` and sits
// in three's pipeline cache. A Surface presenter is held before its first
// draw (`useSurfaceCompiled`); every other object in a canvas draw is held
// by the canvas (`hold`), which draws it with nothing until its first
// pipelines are built, with its last built look while a changed material
// builds, and with nothing while a change to its own state, such as its
// geometry's layout or winding, builds (decisions.md #81). three 0.186 builds a pipeline it
// lacks at the draw, with the blocking `createRenderPipeline`, and Chrome's
// Dawn runs that call on the GPU process's main thread, where the Metal
// compile stops raster and compositing until it returns, for every canvas
// on the page. The asynchronous call compiles on a Dawn worker instead.
//
// The fault, 2026-11-22 (instruments/genie-first-flight): with shaders no cache
// held, Genie's first flight after load froze frames for 183-250 ms and its
// first film flight for 150-267 ms, on blocking builds of 238-314 and 201-219
// ms. three's own `compileAsync`, called outside a frame, did not help: the
// first real draw built another pipeline with the blocking call, because the
// canvas draws through DirectRenderPipeline, whose target and output context
// node exist only during its render.
//
// So each build is made to describe the later draw exactly:
// - It starts in SurfaceCanvas's render wrapper, inside the draw of the scene
//   that holds the mesh. `compileAsync` picks its render target and builds
//   the first object's node graph against `renderer.contextNode` before its
//   first await, so the build gets that draw's target and output transform.
// - It compiles a stand-in: a shallow clone of the mesh with its world
//   matrix, wearing a clone of the material. three reads the write flags and
//   side when it builds the pipeline, after its first await, so a variant
//   cannot be borrowed from the shared material; each one is its own clone.
// - A presenter draws with more than one set of write flags. Surface.Mesh
//   draws write-free until its page may let go; a material can be born with
//   `colorWrite` off and turned on in a frame (Genie's film composite). So
//   each material is built with its own flags, the same with color on, and
//   with every write off. A draw that changes the flags keeps its node
//   build, so each node build also gets the other flags' pipelines
//   (`crossings`).
// - A transparent DoubleSide material draws two passes, BackSide then
//   FrontSide. `compileAsync` builds both from the material as it stands
//   after the frame, DoubleSide, which no draw uses, so each side is its own
//   single-pass clone.
// - The clones are held until the compilation is released. three keeps a
//   pipeline in its cache only while a render object uses it.
// - three creates the pipeline after that first await, outside the draw, and
//   keys it by the renderer's output settings at that moment. The draw sees
//   DirectRenderPipeline's: no tone mapping, the working color space, and so
//   the canvas's MSAA sample count. At rest the renderer has its own output
//   color space, which takes MSAA away. Measured 2026-11-22: every build came
//   out single-sampled and keyed sRGB, and every first draw created its
//   pipeline again with the blocking call. So while a build is pending, the
//   renderer rests in the draw's output settings, and its own are put back
//   around each canvas draw (`draw`).
// - A pipeline built asynchronously once is cheap to build again: measured
//   2026-11-26 on m2 (Chrome 159), a blocking build of a descriptor whose
//   asynchronous build had finished cost 0.2-1 ms on the GPU process, against
//   53-570 ms cold, even after the asynchronous pipeline was dropped and with
//   a new shader module. So a look held back while its replacement builds,
//   or a bake whose renders were built ahead (`prebuildPipelines`), blocks
//   nothing when three later builds the same descriptor itself.
//
// decisions.md #76 and #81 state the rule.
//
// Ownership: this module builds pipelines, says when they are built, and
// holds back what is not. A build three could not finish still resolves (it
// logs the failure); whether a draw put pixels on screen stays with
// surfacePass's primitive count. Renders into a target are not held: a bake
// drawn once with something missing would keep the gap for good, so a bake
// builds its pipelines ahead with `prebuildPipelines` (surfaceDrawPipelines.ts).

import * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { surfaceBelongsToScene } from './surfaceFrame'
import { passMaterials, type Drawable, drawableOf, startBuild, settle, crossings } from './surfaceCompileBuild'
import { pipelineKey, materialPipelineKey, withObjectAndScene, sharedKey, crossingKey, sceneKey, objectStateKey } from './surfacePipelineKey'
import { createOutputRest } from './surfaceOutputRest'
import type { SurfaceCompilation, SurfaceCompiler, CompilationRecord, QueuedCompilation } from './surfaceCompilerTypes'
import { type Look, type HeldObject, CHURN_CHANGES, CHURN_WINDOW_MS, CHURN_REST_MS, UNSEEN_MS, createBuiltLooks, createHeldTally, standIn, bundleOf, rerecordBundles, updateMatricesFirst, skipRenderMatrixUpdate, rollBackScene, type SceneState } from './surfaceHold'

export { installSurfaceCompiler, surfaceCompilerOf, useSurfaceCompiled } from './surfaceCompiled'
export type { SurfaceCompilation, SurfaceCompiler } from './surfaceCompilerTypes'



// ── the canvas hold ────────────────────────────────────────────────────
const compilationMaterials = new WeakMap<SurfaceCompilation, CompilationRecord>()

export function createSurfaceCompiler(renderer: WebGPURenderer, requestDraw: () => void): SurfaceCompiler {
  const queue = new Set<QueuedCompilation>()
  const unadopted = new Set<CompilationRecord>()
  const records = new Map<THREE.Object3D, HeldObject>()
  const looks = createBuiltLooks()
  const release = looks.release
  const held = createHeldTally()
  let disposed = false
  const invalidate = () => {
    if (!disposed) requestDraw()
  }
  // The environment and fog every drawn look was built under.
  let drawnScene: SceneState | null = null
  const stateOf = (scene: THREE.Scene): SceneState => {
    const lights: THREE.Light[] = []
    scene.traverseVisible((object) => {
      if (object instanceof THREE.Light) lights.push(object)
    })
    return { signature: sceneKey(scene, lights, renderer.shadowMap.enabled), environment: scene.environment, fog: scene.fog, lights: new Set(lights) }
  }
  let lastSweep = 0
  const rest = createOutputRest(renderer)
  // three caches a node build when it finishes, so builds of equal keys
  // started together each build in full: 35 of Knobs' meshes built one
  // material's graph at once, 700 ms of main thread (m2, 2026-11-26). A
  // build waits on the running one of its key instead.
  const running = new Map<string, Promise<void>>()
  // Builds of a material under another set of write flags, waiting for the
  // next draw of the scene that holds the object.
  const crossingQueue = new Set<{ readonly object: THREE.Object3D; readonly materials: THREE.Material[]; readonly signature: string; readonly resolve: () => void }>()
  const startBuildOnce = (key: string, begin: () => Promise<void>): Promise<void> => {
    const shared = running.get(key)
    if (shared) return shared
    rest.started()
    let started: Promise<void>
    try {
      started = begin()
    } catch (error) {
      started = Promise.reject(error)
    }
    // A bundle waits to record until no build is running, so on a demand
    // canvas the end of the last build has to ask for the draw that records it.
    const done: Promise<void> = started.finally(() => {
      rest.settled()
      if (running.get(key) === done) running.delete(key)
      if (rest.pending() === 0 && held.total() > 0) invalidate()
    })
    running.set(key, done)
    return done
  }
  const cross = (scene: THREE.Scene, camera: THREE.Camera) => {
    for (const entry of [...crossingQueue]) {
      if (!surfaceBelongsToScene(entry.object, scene)) continue
      crossingQueue.delete(entry)
      // Released while it waited: its clones are disposed.
      if (entry.materials.length === 0) {
        entry.resolve()
        continue
      }
      const builds = crossings(entry.materials).map(({ built, flags }) => {
        return startBuildOnce(crossingKey(entry.object, built, flags, entry.signature), () => {
          const clone = built.clone()
          entry.materials.push(clone)
          const started = startBuild(renderer, scene, camera, entry.object, clone)
          // The node build was found before startBuild returned; the
          // pipeline is made after its first await, with these flags.
          clone.colorWrite = flags.colorWrite
          clone.depthWrite = flags.depthWrite
          clone.stencilWrite = flags.stencilWrite
          return started
        })
      })
      settle(builds, entry.resolve)
    }
  }
  const build = (scene: THREE.Scene, camera: THREE.Camera, object: THREE.Object3D, materials: THREE.Material[], signature: string, resolve: () => void) => {
    const builds = materials.map((material) => startBuildOnce(sharedKey(object, material, signature, false), () => startBuild(renderer, scene, camera, object, material)))
    if (crossings(materials).length === 0) {
      settle(builds, resolve)
      return
    }
    settle(builds, () => {
      crossingQueue.add({ object, materials, signature, resolve })
      invalidate()
    })
  }
  const lookFor = (scene: THREE.Scene, camera: THREE.Camera, object: Drawable, key: string, presenter: boolean, signature: string): Look => {
    const materials = passMaterials(object.material, presenter)
    const keys = [...materials.map((material) => sharedKey(object, material, signature, false)), ...crossings(materials).map(({ built, flags }) => crossingKey(object, built, flags, signature))]
    const look: Look = { key, objectStateKey: objectStateKey(object), signature, materials, keys, built: looks.has(keys) }
    build(scene, camera, object, materials, signature, () => {
      look.built = true
      looks.add(look)
      invalidate()
    })
    return look
  }
  const sweep = (now: number) => {
    if (now - lastSweep < UNSEEN_MS) return
    lastSweep = now
    for (const [object, record] of records) {
      if (now - record.seen < UNSEEN_MS) continue
      release(record.drawn)
      release(record.pending)
      records.delete(object)
    }
  }
  // A churning object draws as three builds it, which is a blocking build,
  // unless a build of the same pipeline is running: three then skips the
  // draw until that build ends (Renderer._renderObjectDirect asks
  // Pipelines.isReady). So it draws its last built look, and counts as held.
  const drawsAsThreeBuilds = (object: Drawable, record: HeldObject, signature: string): THREE.Material | null => {
    if (running.size === 0) return null
    const building = passMaterials(object.material, false).some((pass) => running.has(sharedKey(object, pass, signature, false)))
    return building ? standIn(object, record, signature) : null
  }
  /** Whether the object draws as it is now; otherwise what it draws instead. */
  const consult = (object: Drawable, record: HeldObject, key: string, signature: string, scene: THREE.Scene, camera: THREE.Camera, now: number): THREE.Material | null => {
    if (record.drawn?.key === key) {
      release(record.pending)
      record.pending = null
      return null
    }
    if (record.pending?.key === key) {
      if (!record.pending.built) return standIn(object, record, signature)
      release(record.drawn)
      record.drawn = record.pending
      record.pending = null
      return null
    }
    if (now < record.churnUntil) return drawsAsThreeBuilds(object, record, signature)
    record.changes = record.changes.filter((time) => now - time < CHURN_WINDOW_MS)
    record.changes.push(now)
    release(record.pending)
    record.pending = null
    if (record.drawn && record.changes.length >= CHURN_CHANGES) {
      record.churnUntil = now + CHURN_REST_MS
      return drawsAsThreeBuilds(object, record, signature)
    }
    record.pending = lookFor(scene, camera, object, key, record.presenter, signature)
    if (!record.pending.built) return standIn(object, record, signature)
    release(record.drawn)
    record.drawn = record.pending
    record.pending = null
    return null
  }
  // A prewarm's stand-in is never adopted, so it never counts as held
  // (pipelines.md, "Surface.Prewarm").
  const queueCompilation = (mesh: THREE.Mesh, material: THREE.Material, awaitsAdoption: boolean): SurfaceCompilation => {
    const materials = passMaterials(material)
    const owned: CompilationRecord = { materialKey: materialPipelineKey(mesh, material, true), materials, adopted: false, built: null }
    if (awaitsAdoption) unadopted.add(owned)
    let released = false
    let queued: QueuedCompilation | null = null
    const ready = new Promise<void>((resolve) => {
      queued = { mesh, materials, resolve, owned }
      queue.add(queued)
      invalidate()
    })
    const compilation: SurfaceCompilation = {
      ready,
      release() {
        if (released || owned.adopted) return
        released = true
        unadopted.delete(owned)
        if (queued) queue.delete(queued)
        for (const clone of materials) clone.dispose()
        materials.length = 0
      },
    }
    compilationMaterials.set(compilation, owned)
    return compilation
  }
  return {
    compile: (mesh, material) => queueCompilation(mesh, material, true),
    prewarm: (mesh, material) => queueCompilation(mesh, material, false),
    start(scene, camera) {
      if (!(scene instanceof THREE.Scene) || (queue.size === 0 && crossingQueue.size === 0)) return
      // A stand-in copies its object's world matrix, and a build started
      // before three's update compiled a mirrored presenter for the winding
      // it had before.
      updateMatricesFirst(scene)
      cross(scene, camera)
      for (const entry of [...queue]) {
        if (!surfaceBelongsToScene(entry.mesh, scene)) continue
        queue.delete(entry)
        const state = stateOf(scene)
        entry.owned.built = { scene: state, key: withObjectAndScene(entry.owned.materialKey, entry.mesh, state.signature), objectStateKey: objectStateKey(entry.mesh) }
        build(scene, camera, entry.mesh, entry.materials, state.signature, entry.resolve)
      }
    },
    hold(scene, camera) {
      if (!(scene instanceof THREE.Scene)) return () => {}
      const now = performance.now()
      updateMatricesFirst(scene)
      const drawables: Drawable[] = []
      const lights: THREE.Light[] = []
      scene.traverseVisible((object) => {
        if (object instanceof THREE.Light) {
          lights.push(object)
          return
        }
        const drawable = drawableOf(object)
        if (drawable && drawable.material.visible && object.layers.test(camera.layers)) drawables.push(drawable)
      })
      const signature = sceneKey(scene, lights, renderer.shadowMap.enabled)
      const objectRecords = drawables.map((object) => {
        let record = records.get(object)
        if (!record) {
          // New to the hold: its bundle may have recorded without it.
          record = { presenter: false, drawn: null, pending: null, changes: [], churnUntil: 0, seen: now, bundle: bundleOf(object) }
          records.set(object, record)
        }
        record.seen = now
        return record
      })
      const swaps: [Drawable, THREE.Material][] = []
      const swap = (object: Drawable, instead: THREE.Material) => {
        swaps.push([object, object.material])
        object.material = instead
      }
      // A new environment, fog or light changes every object's pipeline,
      // and a look built under the old scene blocks if drawn under the new.
      // So the draw keeps the old scene, and every object its old look,
      // until every new look is built.
      const sceneChanged = drawnScene !== null && drawnScene.signature !== signature && objectRecords.some((record) => record.drawn)
      let rollback = false
      if (sceneChanged) {
        drawables.forEach((object, index) => {
          const record = objectRecords[index]
          if (!record) return
          const key = pipelineKey(object, object.material, signature, record.presenter)
          if (record.drawn?.key === key) return
          if (record.pending?.key !== key) {
            release(record.pending)
            record.pending = lookFor(scene, camera, object, key, record.presenter, signature)
          }
          if (!record.pending.built) rollback = true
        })
      }
      let restoreScene = () => {}
      if (rollback && drawnScene) {
        restoreScene = rollBackScene(scene, drawnScene, lights)
        const drawnSignature = drawnScene.signature
        drawables.forEach((object, index) => {
          const record = objectRecords[index]
          swap(object, standIn(object, record, drawnSignature))
        })
      } else {
        drawnScene = { signature, environment: scene.environment, fog: scene.fog, lights: new Set(lights) }
        drawables.forEach((object, index) => {
          const record = objectRecords[index]
          if (!record) return
          const instead = consult(object, record, pipelineKey(object, object.material, signature, record.presenter), signature, scene, camera, now)
          if (instead) swap(object, instead)
        })
      }
      held.record(scene, camera, swaps.length + rerecordBundles(drawables, objectRecords, swaps, rest.pending() === 0), now)
      sweep(now)
      const restoreMatrices = skipRenderMatrixUpdate(scene)
      return () => {
        for (const [object, material] of swaps) object.material = material
        restoreScene()
        restoreMatrices()
      }
    },
    adopt(mesh, compilation) {
      const owned = compilationMaterials.get(compilation)
      if (owned) unadopted.delete(owned)
      const built = owned?.built
      if (!owned || owned.adopted || !built || !drawableOf(mesh)) return
      owned.adopted = true
      const previous = records.get(mesh)
      release(previous?.drawn ?? null)
      release(previous?.pending ?? null)
      // The look was built under the scene as it stood then. When it has
      // changed since, the next draw rolls back to that scene until the
      // look for the new one is built.
      drawnScene ??= built.scene
      // A presenter stays invisible until it is adopted, so its bundle
      // recorded without it.
      records.set(mesh, { presenter: true, drawn: { key: built.key, objectStateKey: built.objectStateKey, signature: built.scene.signature, materials: owned.materials, keys: [], built: true }, pending: null, changes: [], churnUntil: 0, seen: performance.now(), bundle: bundleOf(mesh) })
    },
    // What the screen is missing: objects the latest draw of each scene
    // held back or replayed from a stale bundle, and presenters not yet
    // shown. A running build is not counted: an object waiting on one is
    // held, and a build whose object is not held leaves no pixel missing.
    holding: () => held.total() + unadopted.size,
    draw: rest.draw,
    dispose() {
      disposed = true
      held.clear()
      queue.clear()
      unadopted.clear()
      crossingQueue.clear()
      for (const record of records.values()) {
        release(record.drawn)
        release(record.pending)
      }
      records.clear()
      rest.dispose()
    },
  }
}
