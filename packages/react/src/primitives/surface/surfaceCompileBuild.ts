// Pipeline builds — the stand-in clones whose asynchronous builds give an
// object its pipelines before it draws.
//
// The law: a build describes the later draw exactly, so it starts inside that
// draw, from a clone per set of write flags and per side. Each rule and the
// fault that produced it is in surfaceCompile.ts's preamble.
//
// Ownership: this module starts builds and reports their end; what is held,
// and for how long, is surfaceCompile.ts's.

import * as THREE from 'three'
import { ClippingGroup, type WebGPURenderer } from 'three/webgpu'
import { isDevelopmentRuntime } from '../../lib/developmentRuntime'
import { markPipelineStandIn, markStandInMaterial } from './surfaceCompileStandIn'
import { buildWithBuildsInFlight, warnWhilePending } from './surfacePipelineBuilds'

export interface WriteFlags {
  readonly colorWrite: boolean
  readonly depthWrite: boolean
  readonly stencilWrite: boolean
}

const WRITE_FREE: WriteFlags = { colorWrite: false, depthWrite: false, stencilWrite: false }

export const flagsKey = (flags: WriteFlags) => `${flags.colorWrite}${flags.depthWrite}${flags.stencilWrite}`

/**
 * `copy()` of `original`, sharing its `userData`. three copies that object
 * through JSON, which serializes every node and texture kept in it, a texture
 * as a PNG. Gallery's sheet keeps its uniforms there, and its first crossing
 * froze the page for 318 ms in Chrome and 494 ms in Safari, most of it in
 * that copy in Chrome (m5, 2026-12-29).
 */
function sharingUserData<T extends THREE.Material | THREE.Object3D>(original: T, copy: () => T): T {
  const { userData } = original
  original.userData = {}
  try {
    const copied = copy()
    copied.userData = userData
    return copied
  } finally {
    original.userData = userData
  }
}

/** A copy of `material` that only builds and held draws use. */
export const standInClone = (material: THREE.Material) => markStandInMaterial(sharingUserData(material, () => material.clone()))

/**
 * One clone per pipeline the material's draws can use. A presenter draws
 * with its own flags, with color on and write-free; any other object only
 * with its own (`presenter` false).
 */
export function passMaterials(material: THREE.Material, presenter = true): THREE.Material[] {
  return passFlags(material, presenter).flatMap((flags) =>
    passSides(material).map((side) => {
      const clone = standInClone(material)
      clone.colorWrite = flags.colorWrite
      clone.depthWrite = flags.depthWrite
      clone.stencilWrite = flags.stencilWrite
      clone.side = side
      return clone
    }),
  )
}

/** The write flags `material` draws with: a presenter's authored set, and the ones it draws its parts with. */
function passFlags(material: THREE.Material, presenter: boolean): WriteFlags[] {
  const authored: WriteFlags = { colorWrite: material.colorWrite, depthWrite: material.depthWrite, stencilWrite: material.stencilWrite }
  const flagSets = new Map<string, WriteFlags>()
  for (const flags of presenter ? [authored, { ...authored, colorWrite: true }, WRITE_FREE] : [authored]) flagSets.set(flagsKey(flags), flags)
  return [...flagSets.values()]
}

/** The sides three draws a material with: a transparent DoubleSide one in two passes. */
function passSides(material: THREE.Material): THREE.Side[] {
  const twoPass = material.transparent && material.side === THREE.DoubleSide && !material.forceSinglePass
  return twoPass ? [THREE.BackSide, THREE.FrontSide] : [material.side]
}

/** A build of the pipeline `built`'s node build takes under other write flags. */
export interface Crossing {
  readonly built: THREE.Material
  readonly flags: WriteFlags
}

/**
 * The builds that give each of `clones`' node builds a pipeline under each
 * other set of write flags of the same side. A draw that changes a
 * material's flags keeps the node build its render object began with, and
 * three's WGSL for one key is not always the same text: the page's first
 * physical-material build ordered its functions differently from later
 * ones, so a clone built with color on did not give the pipeline the
 * write-free one's render object later drew with color on, which three
 * built with the blocking call (Bench, m2, 2026-11-27).
 */
export function crossings(clones: readonly THREE.Material[]): Crossing[] {
  return clones.flatMap((built) =>
    clones
      .filter((other) => other.side === built.side && flagsKey(other) !== flagsKey(built))
      .map((other) => ({ built, flags: { colorWrite: other.colorWrite, depthWrite: other.depthWrite, stencilWrite: other.stencilWrite } })),
  )
}

/** An object of a class three draws, whose material can be an array. */
export type DrawnObject = THREE.Mesh | THREE.Points | THREE.Line | THREE.Sprite

export const isDrawnObject = (object: THREE.Object3D): object is DrawnObject =>
  object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Line || object instanceof THREE.Sprite

/** An object three draws with one material. */
export type Drawable = THREE.Object3D & { material: THREE.Material }

export function drawableOf(object: THREE.Object3D): Drawable | null {
  if (!isDrawnObject(object)) return null
  // A batched mesh keys its pipeline by its own data textures, which a
  // stand-in would not share.
  if (object instanceof THREE.BatchedMesh) return null
  // three takes clipping planes from the ClippingGroups a draw passes
  // through, and a stand-in compiled on its own passes through none.
  for (let parent = object.parent; parent; parent = parent.parent) if (parent instanceof ClippingGroup && parent.enabled) return null
  // SAFETY: the checks above admit only classes that carry a material, and an array is refused.
  return object.material instanceof THREE.Material ? (object as Drawable) : null
}

/**
 * Begin one build. Everything up to `compileAsync`'s first await runs here,
 * inside the caller's draw. A scene background would be collected ahead of
 * the stand-in and build first, pushing the stand-in's node build past that
 * await, so the background is lifted for the synchronous part only.
 */
export function startBuild(renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, object: THREE.Object3D, material: THREE.Material): Promise<void> {
  const standIn = sharingUserData(object, () => object.clone(false))
  markPipelineStandIn(standIn)
  // three keys the build of an instanced mesh, or of any object drawn more
  // than once, by its uuid; Mesh.copy does not copy `count`.
  standIn.uuid = object.uuid
  if ((standIn instanceof THREE.Mesh || standIn instanceof THREE.Sprite) && (object instanceof THREE.Mesh || object instanceof THREE.Sprite)) standIn.count = object.count
  // The object draws with the node build compiled for its stand-in, and
  // that build reads some per-object values from the object it was built
  // for: an InstancedMesh's instance matrices, colors and morph weights
  // (three's Instance.js and Morph.js), and a Sprite's center
  // (SpriteNodeMaterial). copy() clones each, so the object drew with its
  // stand-in's values, frozen at the clone (probe:hold-object-keys, m2,
  // 2026-12-02). The stand-in shares the object's.
  if (standIn instanceof THREE.InstancedMesh && object instanceof THREE.InstancedMesh) {
    standIn.instanceMatrix = object.instanceMatrix
    standIn.instanceColor = object.instanceColor
    standIn.morphTexture = object.morphTexture
  }
  if (standIn instanceof THREE.Sprite && object instanceof THREE.Sprite) standIn.center = object.center
  // SAFETY: drawableOf and compile() admit only objects three draws with a material.
  const drawable = standIn as Drawable
  drawable.material = material
  standIn.matrixAutoUpdate = false
  standIn.matrix.copy(object.matrixWorld)
  standIn.matrixWorld.copy(object.matrixWorld)
  standIn.visible = true
  standIn.frustumCulled = false
  let collected = false
  standIn.onBeforeRender = () => {
    collected = true
  }
  // three keys a compile's lights by its scene and builds its nodes later,
  // from whatever lights that scene's last draw saw. A held draw hides the
  // lights that arrived since, so a build keyed by the real scene would be
  // for the old lights. A view of the scene of its own keeps this build's
  // lights as they are now, and reads everything else from the scene. It keeps
  // the environment and fog too: a held draw puts back the ones before for a
  // new object's build, and three reads both again after its first await.
  const view: THREE.Scene = Object.create(scene)
  view.environment = scene.environment
  view.fog = scene.fog
  view.background = null
  view.backgroundNode = null
  const built = buildWithBuildsInFlight(renderer, process.env.NODE_ENV !== 'production' ? warnWhilePending(standIn, () => renderer.compileAsync(standIn, camera, view)) : () => renderer.compileAsync(standIn, camera, view))
  if (collected) return built
  return built.then(() => {
    throw new Error('the mesh was not collected for the compile; check its layers against the camera')
  })
}

export function settle(builds: Promise<void>[], resolve: () => void): void {
  void Promise.allSettled(builds).then((results) => {
    for (const result of results) {
      if (result.status === 'rejected' && isDevelopmentRuntime()) {
        console.error('[munari] a pipeline could not be built before its first draw, so it draws as three builds it.', result.reason)
      }
    }
    resolve()
  })
}
