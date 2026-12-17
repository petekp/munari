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
import { objectStateKey } from './surfacePipelineKey'

/** The scene state a draw was held against: its signature, environment, fog and lights. */
export type SceneState = { readonly signature: string; readonly environment: THREE.Texture | null; readonly fog: THREE.Scene['fog']; readonly lights: ReadonlySet<THREE.Light> }

/** A set of stand-in clones whose builds give a look its pipelines. */
export interface Look {
  readonly key: string
  /** The object state the look was built under (`objectStateKey`). */
  readonly objectStateKey: string
  /** The scene the look was built under; drawn under another, it blocks. */
  readonly signature: string
  readonly materials: THREE.Material[]
  /** The shared keys of every build the look needs, crossings included. */
  readonly keys: readonly string[]
  built: boolean
}

export interface HeldObject {
  readonly presenter: boolean
  drawn: Look | null
  pending: Look | null
  /** Times of recent new looks, for the churn rule. */
  changes: number[]
  churnUntil: number
  seen: number
  /**
   * The BundleGroup that holds the object, set while a draw holds it back.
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

/**
 * After a hold, mark the bundle of each object it held, and record again
 * the bundle of each object it no longer holds once `settled`. Returns how
 * many released objects still replay from a bundle recorded while held.
 */
export function rerecordBundles(objects: readonly THREE.Object3D[], records: readonly (HeldObject | undefined)[], swaps: readonly (readonly [THREE.Object3D, THREE.Material])[], settled: boolean): number {
  const swapped = new Set(swaps.map(([object]) => object))
  const rerecord = new Set<BundleGroup>()
  let stale = 0
  objects.forEach((object, index) => {
    const record = records[index]
    if (!record) return
    if (swapped.has(object)) record.bundle ??= bundleOf(object)
    else if (record.bundle && settled) {
      rerecord.add(record.bundle)
      record.bundle = null
    } else if (record.bundle) stale++
  })
  for (const bundle of rerecord) bundle.needsUpdate = true
  return stale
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

// A material whose pipeline changes this often is animating its shader, and
// holding each version would show only old looks, so it draws as three
// builds it for a while. By judgment, unmeasured.
export const CHURN_CHANGES = 3
export const CHURN_WINDOW_MS = 1000
export const CHURN_REST_MS = 2000
// Records of objects no draw has held for this long are released. By
// judgment: long enough that a toggled object keeps its look.
export const UNSEEN_MS = 10_000

function disposeLook(look: Look | null): void {
  if (!look) return
  for (const material of look.materials) material.dispose()
  look.materials.length = 0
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

/** The built clone that draws like `material` does now, for the look it stands in for. */
export function snapshotOf(look: Look, material: THREE.Material): THREE.Material {
  return look.materials.find((clone) => clone.colorWrite === material.colorWrite && clone.depthWrite === material.depthWrite && clone.stencilWrite === material.stencilWrite && clone.side === material.side) ?? look.materials[0] ?? NOTHING
}

/**
 * What an object draws while its new look builds, under the scene with
 * `signature`: its last built look, when that look was built under that
 * scene and the object's state as it is now. Drawn on a changed geometry
 * layout or winding, the last look needed a pipeline nobody built, and three
 * built it with the blocking call (probe:hold-object-keys, m2, 2026-12-02).
 */
export const standIn = (object: THREE.Object3D & { material: THREE.Material }, record: HeldObject | undefined, signature: string): THREE.Material =>
  record?.drawn?.signature === signature && record.drawn.objectStateKey === objectStateKey(object) ? snapshotOf(record.drawn, object.material) : NOTHING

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
