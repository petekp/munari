// Held looks — what the canvas hold draws for an object while its new
// pipelines build: its last built look, or nothing.
//
// The law: an object whose pipelines are not built is never drawn as it is
// (decisions.md #81). Its last built look stands in when it was built under
// the object's state as it is now. Otherwise, and for an object with none, it
// draws nothing; three skips an invisible material without building for it.
//
// Ownership: the records and stand-ins; when to hold is surfaceCompile.ts's.

import * as THREE from 'three'
import { BundleGroup } from 'three/webgpu'
import { flagsKey, standInClone } from './surfaceCompileBuild'
import { objectStateKey, sceneKey } from './surfacePipelineKey'

/** The scene state a draw was held against: its signature, environment, fog and lights. */
export type SceneState = { readonly signature: string; readonly environment: THREE.Texture | null; readonly fog: THREE.Scene['fog']; readonly lights: ReadonlySet<THREE.Light> }

export function sceneStateOf(scene: THREE.Scene, shadows: boolean): SceneState {
  const lights: THREE.Light[] = []
  scene.traverseVisible((object) => {
    if (object instanceof THREE.Light) lights.push(object)
  })
  return { signature: sceneKey(scene, lights, shadows), environment: scene.environment, fog: scene.fog, lights: new Set(lights) }
}

/**
 * A scene the canvas draws. Each scene keeps its own state, because a frame
 * can draw a scene and then a HUD: kept once per canvas, the HUD's state was
 * what the scene rolled back to.
 */
export interface SceneRecord {
  /** The state the scene's latest screen draw was held against; null before one, or once a release let it go. */
  state: SceneState | null
  /** The state the scene waits to show, and when a draw first asked for it. */
  next: { readonly signature: string; readonly askedAt: number } | null
  /** The frame of the scene's latest draw, to the screen or into a target. */
  frame: number
  seen: number
}

/** A set of stand-in clones whose builds give a look its pipelines. */
export interface Look {
  readonly key: string
  /** The object state the look was built under (`objectStateKey`). */
  readonly objectStateKey: string
  /** The scene the look was built under; drawn under another, it blocks. */
  readonly signature: string
  readonly materials: THREE.Material[]
  /**
   * The double-sided clones held draws use, by write flags. They stay out of
   * `materials`, whose sides a build reads after its first await: a look whose
   * keys another look built counts as built while its own builds still run.
   */
  readonly bothSides: Map<string, THREE.Material>
  /** The shared keys of every build the look needs, crossings included. */
  readonly keys: readonly string[]
  /** Another look had built them when this one was asked for. */
  readonly isReused: boolean
  built: boolean
  /**
   * The looks still building of the ones asked for in the same draw, this one
   * included. An object keeps its last look until none is left, so cards that
   * one light change rebuilds switch in one frame.
   */
  readonly batch: Set<Look>
  /**
   * False once a released texture its clones sample may be freed: the look
   * keeps its pipelines in three's cache, but never draws in place of the
   * object again.
   */
  canStandIn: boolean
}

/** Whether `record`'s object can draw under the scene with `signature`. */
export const isReadyFor = ({ drawn, pending }: HeldObject, signature: string): boolean =>
  drawn?.signature === signature || (pending?.signature === signature && isReady(pending))

/** Whether an object can switch to `look`: it is built, and so is every look asked for with it. */
export const isReady = (look: Look): boolean => look.built && look.batch.size === 0

export interface HeldObject {
  readonly presenter: boolean
  drawn: Look | null
  pending: Look | null
  /** The latest draw that asked for `pending`. */
  pendingAsked: number
  /** Since when the object has not drawn the newest look it had to wait for. */
  waitingSince: number | null
  seen: number
  /** The frame of the latest draw that held the object. */
  frame: number
  /** Whether that draw showed the drawn look in place of the object. */
  showsLook: boolean
  /**
   * The BundleGroup to record again: the object's, set while a draw holds
   * it back or once its bundle's latest recording is known to leave it out.
   * A bundle records its objects once and replays that recording until its
   * version moves, so a held object stays missing, or keeps its stand-in,
   * in every replay. The bundle records again at the first draw where the
   * object draws as itself and no build is pending: recorded at the draw
   * the hold lifted, with the canvas's other builds still running, it
   * replayed a blank output in every later frame (gate:frame-surface bundle,
   * m2 WebGPU, 2026-12-01); recorded one draw later, it drew the source.
   */
  bundle: BundleGroup | null
}

/** The nearest BundleGroup above `object`, whose recording holds its draws. */
export function bundleOf(object: THREE.Object3D): BundleGroup | null {
  for (let parent = object.parent; parent; parent = parent.parent) {
    if (parent instanceof BundleGroup) return parent
  }
  return null
}

export function heldRecord(presenter: boolean, drawn: Look | null, now: number, frame: number): HeldObject {
  return { presenter, drawn, pending: null, pendingAsked: now, waitingSince: null, seen: now, frame, showsLook: false, bundle: null }
}

/** The objects a bundle's recording for one camera holds, and the version it was recorded at. */
interface BundleRecording {
  readonly version: number
  readonly objects: WeakSet<THREE.Object3D>
  readonly draw: number
}

/**
 * After each hold, mark the bundle of each object it held, and of each
 * object its bundle's latest recording leaves out; record again the bundle
 * of each such object it no longer holds once `settled`. Returns how many
 * drawn objects replay from a bundle recorded without them.
 *
 * three keeps a recording per bundle and camera, and records again only
 * when the bundle's version moves (Renderer._renderBundle), whatever its
 * children do. So an object that joins a bundle, by being added, shown,
 * placed on the camera's layers or adopted as a presenter, replays as
 * missing. The canvas learns what a recording holds from the draws it holds:
 * a version it has not seen records with the objects of that draw. A bundle
 * it has never seen recorded at a time it cannot know, so it records again.
 */
export function createBundleRecordings() {
  const byCamera = new WeakMap<THREE.Camera, WeakMap<BundleGroup, BundleRecording>>()
  let draw = 0
  return (camera: THREE.Camera, objects: readonly THREE.Object3D[], records: readonly (HeldObject | undefined)[], swaps: readonly (readonly [THREE.Object3D, THREE.Material])[], settled: boolean): number => {
    let recordings = byCamera.get(camera)
    if (!recordings) byCamera.set(camera, (recordings = new WeakMap()))
    const swapped = new Set(swaps.map(([object]) => object))
    const rerecord = new Set<BundleGroup>()
    let stale = 0
    objects.forEach((object, index) => {
      const record = records[index]
      const bundle = bundleOf(object)
      if (!record) return
      if (bundle) {
        const recording = recordings.get(bundle)
        const recordedWithout = !recording || (recording.version === bundle.version && !recording.objects.has(object))
        if (recordedWithout || swapped.has(object)) record.bundle ??= bundle
      }
      if (swapped.has(object)) return
      if (record.bundle && settled) {
        rerecord.add(record.bundle)
        record.bundle = null
      } else if (record.bundle) stale++
    })
    for (const bundle of rerecord) bundle.needsUpdate = true
    draw++
    for (const object of objects) {
      const bundle = bundleOf(object)
      if (!bundle) continue
      let recording = recordings.get(bundle)
      if (recording?.version !== bundle.version) recordings.set(bundle, (recording = { version: bundle.version, objects: new WeakSet(), draw }))
      if (recording.draw === draw) recording.objects.add(object)
    }
    return stale
  }
}

/**
 * What the canvas's screen draws held back, kept per scene and camera. A
 * canvas that draws a scene and then a HUD in one frame must not let the
 * HUD's count replace the scene's. A pair not drawn for `UNSEEN_MS` stops
 * counting, because its pixels have left the screen.
 */
export function createHeldTally() {
  const byDraw = new Map<string, { count: number; seen: number }>()
  return {
    record(scene: THREE.Scene, camera: THREE.Camera, count: number, now: number): void {
      byDraw.set(scene.uuid + camera.uuid, { count, seen: now })
      for (const [draw, entry] of byDraw) if (now - entry.seen >= UNSEEN_MS) byDraw.delete(draw)
    },
    total(): number {
      let total = 0
      for (const entry of byDraw.values()) total += entry.count
      return total
    },
    clear: () => byDraw.clear(),
  }
}

// Drawn in place of an object whose first pipelines are building: three
// skips an invisible material without building anything for it, and still
// draws the object's children.
export const NOTHING = new THREE.MeshBasicMaterial({ visible: false })

// An object that has waited this long stops starting over. It draws the look it
// waits for before it asks for a newer one, or, when the scene's lights moved
// on, builds the newer one without waiting for turns. Just over the time 12
// finishes take in turns (460 ms, m5, 2026-12-26), so one quick change of mind
// never shows the look in between.
export const LONGEST_WAIT_MS = 500
// A new state of the scene that has waited this long no longer waits for objects
// that arrive later. Twice what 12 finishes take, so cards added during one
// change show without a gap on a Mac half as fast.
export const LONGEST_ARRIVALS_MS = 1000
// Records of objects no draw has held for this long are released. By
// judgment: long enough that a toggled object keeps its look.
export const UNSEEN_MS = 10_000

function disposeLook(look: Look | null): void {
  if (!look) return
  for (const material of [...look.materials, ...look.bothSides.values()]) material.dispose()
  look.materials.length = 0
  look.bothSides.clear()
}

/**
 * The shared keys whose pipelines a built look's clones keep in three's
 * cache. An object new to the hold whose keys are all here draws at once: a
 * FrameSurface mounted again over the same source is a new mesh and
 * material with the same keys, and holding it showed one clear frame per
 * remount (gate:frame-surface, 2026-11-27).
 */
export interface BuiltLooks {
  /**
   * Count a look whose builds have finished, unless it was released first:
   * its clones are disposed, and three keeps a pipeline only while a render
   * object uses it.
   */
  add(look: Look): void
  has(keys: readonly string[]): boolean
  /** Dispose a look's clones, and stop counting its keys. */
  release(look: Look | null): void
}

export function createBuiltLooks(): BuiltLooks {
  const counts = new Map<string, number>()
  const counted = new WeakSet<Look>()
  const released = new WeakSet<Look>()
  return {
    add(look) {
      if (counted.has(look) || released.has(look)) return
      counted.add(look)
      for (const key of look.keys) counts.set(key, (counts.get(key) ?? 0) + 1)
    },
    has: (keys) => keys.every((key) => (counts.get(key) ?? 0) > 0),
    release(look) {
      if (look) released.add(look)
      look?.batch.delete(look)
      if (look && counted.delete(look)) {
        for (const key of look.keys) {
          const left = (counts.get(key) ?? 1) - 1
          if (left > 0) counts.set(key, left)
          else counts.delete(key)
        }
      }
      disposeLook(look)
    },
  }
}

/**
 * What a built look draws in place of an object whose material is now
 * `material`: the clone built with that material's write flags, on the look's
 * own sides. three draws a transparent double-sided material in two passes,
 * and the look has a clone for each. Drawn alone, the back one is culled on a
 * card that faces the camera, so a double-sided finish vanished for the 3 to 5
 * frames its next pipeline took to build (m2, 2026-12-26). One double-sided
 * clone makes three draw both passes, with the pipelines the two clones built.
 */
export function snapshotOf(look: Look, material: THREE.Material): THREE.Material {
  const flags = flagsKey(material)
  const passes = look.materials.filter((clone) => flagsKey(clone) === flags)
  const [clone = look.materials[0] ?? NOTHING] = passes
  const drawsBothSides = passes.some(({ side }) => side === THREE.BackSide) && passes.some(({ side }) => side === THREE.FrontSide)
  if (!drawsBothSides) return clone
  const kept = look.bothSides.get(flags)
  if (kept) return kept
  const twoSided = standInClone(clone)
  twoSided.side = THREE.DoubleSide
  look.bothSides.set(flags, twoSided)
  return twoSided
}

/**
 * What an object draws while its new look builds, under the scene with
 * `signature`: its last built look, when that look was built under that
 * scene and the object's state as it is now. Drawn on a changed geometry
 * layout or winding, the last look needed a pipeline nobody built, and three
 * built it with the blocking call (probe:hold-object-keys, m2, 2026-12-02).
 */
export const standIn = (object: THREE.Object3D & { material: THREE.Material }, record: HeldObject | undefined, signature: string): THREE.Material =>
  record?.drawn && canShow(record.drawn, object, signature) ? snapshotOf(record.drawn, object.material) : NOTHING

/** Whether `look` can draw in place of `object` as it is now, under the scene with `signature`. */
export const canShow = (look: Look, object: THREE.Object3D, signature: string): boolean =>
  look.canStandIn && look.signature === signature && look.objectStateKey === objectStateKey(object)

/**
 * Whether a rolled-back scene stands as `drawn` did, so that a build in it
 * makes pipelines for that state. A light that left since is missing from it.
 */
export const rollsBackWhole = (drawn: SceneState, lights: readonly THREE.Light[], shadows: boolean): boolean =>
  sceneKey(drawn, lights.filter((light) => drawn.lights.has(light)), shadows) === drawn.signature

/**
 * Put back the environment and fog of `drawn` and hide each light that
 * arrived since; returns the undo. A light that left cannot be brought
 * back, and a look drawn without it blocks.
 */
export function rollBackScene(scene: THREE.Scene, drawn: SceneState, lights: readonly THREE.Light[]): () => void {
  const { environment, fog } = scene
  const arrived = lights.filter((light) => !drawn.lights.has(light))
  scene.environment = drawn.environment
  scene.fog = drawn.fog
  for (const light of arrived) light.visible = false
  return () => {
    scene.environment = environment
    scene.fog = fog
    for (const light of arrived) light.visible = true
  }
}

/**
 * Update the scene's world matrices before the hold keys its objects. three
 * updates them inside render, after the hold has keyed every object, so a
 * mirroring matrix reached a draw keyed for the winding before it
 * (probe:hold-object-keys, m2, 2026-12-02).
 */
export function updateMatricesFirst(scene: THREE.Scene): void {
  if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld()
}

/**
 * Keep render from updating the matrices `updateMatricesFirst` updated;
 * returns the undo. Called only once the hold can no longer throw, so a
 * failed hold cannot leave the scene's matrices frozen.
 */
export function skipRenderMatrixUpdate(scene: THREE.Scene): () => void {
  const updatesMatrices = scene.matrixWorldAutoUpdate
  scene.matrixWorldAutoUpdate = false
  return () => {
    scene.matrixWorldAutoUpdate = updatesMatrices
  }
}
