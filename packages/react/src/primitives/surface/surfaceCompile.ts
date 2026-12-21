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
// When a released texture may be freed is surfaceTextureRelease.ts's.

import * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { surfaceBelongsToScene } from './surfaceFrame'
import { passMaterials, type Drawable, drawableOf, crossings } from './surfaceCompileBuild'
import { pipelineKey, materialPipelineKey, withObjectAndScene, sharedKey, crossingKey, passKeys, sceneKey, objectStateKey } from './surfacePipelineKey'
import { createOutputRest } from './surfaceOutputRest'
import type { SurfaceCompilation, SurfaceCompiler, CompilationRecord, QueuedCompilation } from './surfaceCompilerTypes'
import { type Look, type HeldObject, CHURN_CHANGES, CHURN_WINDOW_MS, CHURN_REST_MS, UNSEEN_MS, NOTHING, bundleOf, diagHold, createBuiltLooks, createHeldTally, standIn, heldRecord, createBundleRecordings, updateMatricesFirst, skipRenderMatrixUpdate, rollBackScene } from './surfaceHold'
import { createTextureReleases } from './surfaceTextureRelease'
import { createSceneRecords } from './surfaceSceneRecords'
import { createBuildRunner } from './surfaceCompileRunner'

export { installSurfaceCompiler, releaseWhenUndrawn, surfaceCompilerOf, useSurfaceCompiled } from './surfaceCompiled'
export type { SurfaceCompilation, SurfaceCompiler, TextureRelease } from './surfaceCompilerTypes'



// ── the canvas hold ────────────────────────────────────────────────────
const compilationMaterials = new WeakMap<SurfaceCompilation, CompilationRecord>()

// What three draws, not what the compiler can hold: material arrays,
// batched meshes and clipped objects count, and a hidden material does not.
const sceneHasDrawable = (scene: THREE.Scene, camera: THREE.Camera) => {
  let found = false
  scene.traverseVisible((object) => {
    if (found || !object.layers.test(camera.layers)) return
    if (!(object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Line || object instanceof THREE.Sprite)) return
    const materials: readonly THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material]
    found = materials.some((material) => material.visible)
  })
  return found
}

export function createSurfaceCompiler(renderer: WebGPURenderer, requestDraw: () => void): SurfaceCompiler {
  const queue = new Set<QueuedCompilation>()
  const unadopted = new Set<CompilationRecord>()
  const records = new Map<THREE.Object3D, HeldObject>()
  const looks = createBuiltLooks()
  const rerecordBundles = createBundleRecordings()
  const release = looks.release
  const held = createHeldTally()
  let disposed = false
  const invalidate = () => {
    if (!disposed) requestDraw()
  }
  const scenes = createSceneRecords(() => renderer.shadowMap.enabled)
  let lastSweep = 0
  const rest = createOutputRest(renderer)
  const builds = createBuildRunner(renderer, rest, {
    requestDraw: invalidate,
    // A bundle waits to record until no build is running, so on a demand
    // canvas the end of the last build has to ask for the draw that records it.
    lastBuildSettled: () => {
      if (held.total() > 0) invalidate()
    },
  })
  const { build } = builds
  const lookFor = (scene: THREE.Scene, camera: THREE.Camera, object: Drawable, key: string, presenter: boolean, signature: string): Look => {
    const materials = passMaterials(object.material, presenter)
    const keys = [...materials.map((material) => sharedKey(object, material, signature, false)), ...crossings(materials).map(({ built, flags }) => crossingKey(object, built, flags, signature))]
    const look: Look = { key, objectStateKey: objectStateKey(object), signature, materials, keys, built: looks.has(keys), canStandIn: true }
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
    scenes.sweep(now)
  }
  // A bundle replays what it recorded until its version moves, so an object
  // in one that changes look, even to a look already built, records it
  // again. Switched back to an environment whose looks were built, a bundle
  // kept drawing the environment before.
  const drawsNewLook = (object: Drawable, record: HeldObject) => {
    release(record.drawn)
    record.drawn = record.pending
    record.pending = null
    record.bundle ??= bundleOf(object)
  }
  // A churning object draws as three builds it, which is a blocking build,
  // unless a build of a pipeline it draws with is running: three then skips
  // the draw until that build ends (Renderer._renderObjectDirect asks
  // Pipelines.isReady). So it draws its last built look, and counts as held.
  // A presenter draws under each of its write flags.
  const drawsAsThreeBuilds = (object: Drawable, record: HeldObject, signature: string): THREE.Material | null => {
    ;(globalThis as unknown as { __holdPath?: string }).__holdPath += builds.anyRunning() ? '+running' : '+idle'
    if (!builds.anyRunning()) return null
    const waits = passKeys(object, object.material, signature, record.presenter).some(builds.isBuilding)
    return waits ? standIn(object, record, signature) : null
  }
  /** Whether the object draws as it is now; otherwise what it draws instead. */
  const consult = (object: Drawable, record: HeldObject, key: string, signature: string, scene: THREE.Scene, camera: THREE.Camera, now: number): THREE.Material | null => {
    ;(globalThis as unknown as { __holdPath?: string }).__holdPath = 'drawn'
    if (record.drawn?.key === key) {
      release(record.pending)
      record.pending = null
      return null
    }
    ;(globalThis as unknown as { __holdPath?: string }).__holdPath = 'pending'
    if (record.pending?.key === key) {
      if (!record.pending.built) return standIn(object, record, signature)
      drawsNewLook(object, record)
      return null
    }
    ;(globalThis as unknown as { __holdPath?: string }).__holdPath = 'churning'
    if (now < record.churnUntil) return drawsAsThreeBuilds(object, record, signature)
    record.changes = record.changes.filter((time) => now - time < CHURN_WINDOW_MS)
    record.changes.push(now)
    release(record.pending)
    record.pending = null
    if (record.drawn && record.changes.length >= CHURN_CHANGES) {
      record.churnUntil = now + CHURN_REST_MS
      ;(globalThis as unknown as { __holdPath?: string }).__holdPath = 'churn-start'
      return drawsAsThreeBuilds(object, record, signature)
    }
    record.pending = lookFor(scene, camera, object, key, record.presenter, signature)
    ;(globalThis as unknown as { __holdPath?: string }).__holdPath = 'new-look'
    if (!record.pending.built) return standIn(object, record, signature)
    drawsNewLook(object, record)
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
  const releases = createTextureReleases({ scenes: scenes.all, records, presenterMaterials: () => [...unadopted].flatMap((owned) => owned.materials), buildingMaterials: builds.buildingMaterials, requestDraw: invalidate })
  return {
    compile: (mesh, material) => queueCompilation(mesh, material, true),
    prewarm: (mesh, material) => queueCompilation(mesh, material, false),
    start(scene, camera) {
      if (!(scene instanceof THREE.Scene)) return
      scenes.noteDrawn(scene, performance.now(), false)
      if (!scenes.drewObjects(scene) && sceneHasDrawable(scene, camera)) scenes.noteObjectsDrawn(scene)
      if (queue.size === 0 && builds.crossingsWaiting() === 0) return
      // A stand-in copies its object's world matrix, and a build started
      // before three's update compiled a mirrored presenter for the winding
      // it had before.
      updateMatricesFirst(scene)
      builds.cross(scene, camera)
      for (const entry of [...queue]) {
        if (!surfaceBelongsToScene(entry.mesh, scene)) continue
        queue.delete(entry)
        const state = scenes.stateOf(scene)
        entry.owned.built = { drawnIn: scene, scene: state, key: withObjectAndScene(entry.owned.materialKey, entry.mesh, state.signature), objectStateKey: objectStateKey(entry.mesh) }
        build(scene, camera, entry.mesh, entry.materials, state.signature, entry.resolve)
      }
    },
    hold(scene, camera) {
      if (!(scene instanceof THREE.Scene)) return () => {}
      const now = performance.now()
      const sceneRecord = scenes.noteDrawn(scene, now, true)
      const { frame } = scenes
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
          record = heldRecord(false, null, now, frame)
          records.set(object, record)
        }
        record.seen = now
        record.frame = frame
        record.showsLook = false
        return record
      })
      const swaps: [Drawable, THREE.Material][] = []
      const swap = (object: Drawable, record: HeldObject | undefined, instead: THREE.Material) => {
        swaps.push([object, object.material])
        object.material = instead
        if (record) record.showsLook = instead !== NOTHING
      }
      const drawnScene = sceneRecord.state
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
          swap(object, record, standIn(object, record, drawnSignature))
        })
      } else {
        sceneRecord.state = { signature, environment: scene.environment, fog: scene.fog, lights: new Set(lights) }
        drawables.forEach((object, index) => {
          const record = objectRecords[index]
          if (!record) return
          const instead = consult(object, record, pipelineKey(object, object.material, signature, record.presenter), signature, scene, camera, now)
          diagHold(object, frame, instead)
          if (instead) swap(object, record, instead)
        })
      }
      held.record(scene, camera, swaps.length + rerecordBundles(camera, drawables, objectRecords, swaps, rest.pending() === 0), now)
      releases.recordBundles(rest.pending() === 0)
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
      const now = performance.now()
      scenes.recordOf(built.drawnIn, now).state ??= built.scene
      records.set(mesh, heldRecord(true, { key: built.key, objectStateKey: built.objectStateKey, signature: built.scene.signature, materials: owned.materials, keys: [], built: true, canStandIn: true }, now, -1))
    },
    // What the screen is missing: objects the latest draw of each scene
    // held back or replayed from a stale bundle, and presenters not yet
    // shown. A running build is not counted: an object waiting on one is
    // held, and a build whose object is not held leaves no pixel missing.
    holding: () => held.total() + unadopted.size,
    draw: rest.draw,
    releaseTexture: releases.add,
    drewObjects: scenes.drewObjects,
    heldEnvironment: scenes.heldEnvironment,
    frameEnded() {
      const ended = scenes.endFrame()
      if (ended !== null && releases.waiting > 0) releases.settle(ended)
    },
    dispose() {
      disposed = true
      held.clear()
      queue.clear()
      unadopted.clear()
      builds.clear()
      for (const record of records.values()) {
        release(record.drawn)
        release(record.pending)
      }
      records.clear()
      scenes.clear()
      rest.dispose()
      return releases.take()
    },
  }
}
