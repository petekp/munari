// Scene occlusion of a Surface hit — a nearer visible mesh that is not a
// Surface takes the pointer from the Surface behind it (decisions.md #78).
//
// The law: a ray hit on a Surface counts only when no other mesh is strictly
// nearer along the same ray. Only a THREE.Mesh blocks (InstancedMesh and
// SkinnedMesh included); Points, Lines and Sprites never do. A mesh blocks
// only on the layers of the canvas's R3F raycaster, whichever route asks, and
// only where three draws it: a mesh hidden by its own or an ancestor's
// `visible = false` is skipped, because three's Raycaster tests layers and
// never visibility, and so is a hit on a material, or a material group, with
// `visible: false`. Opacity and `colorWrite` do not count, so a fully
// transparent mesh is a hit proxy that blocks. A Surface's own child blocks it
// only as part of a control (surfaceControls.ts), so an overlay drawn as a
// child does not; and a mesh whose `raycast` is a no-op never intersects,
// which is how a scene opts a prop out.
//
// The fault: until 0.6.0 only meshes with R3F handlers that stopped
// propagation could block. CanvasPointerGate raycast Surface meshes alone,
// and R3F delivers only to objects with handlers, so a press on a model's
// spout focused the HTML note wrapped behind it (23 Nov 2026). The native route
// had no occlusion check at all.
//
// Ownership: useSurfacePointerRegion marks each Surface mesh. Its hit region
// (surfaceHitRegion.ts) asks `sceneMeshCovers`, and every relay consumer (the
// gate, R3F delivery, the arrival move) goes through that raycast. The native
// route asks it for the pointer's point (surfacePointerReading.ts). The scene
// owns which props opt out.

import * as THREE from 'three'
import type { RootState } from '@react-three/fiber'
import { lastPointerPlace } from '@munari/core'
import { hearsPointer } from './surfaceControls'
import { isShown } from './surfaceCulling'

/** What the occlusion test reads from the R3F root a Surface draws in. */
export interface OcclusionCanvas {
  readonly raycaster: THREE.Raycaster
}

const surfaces = new WeakMap<THREE.Object3D, () => OcclusionCanvas>()

/** Count `mesh` as a Surface: `surfaceOverlap.ts` ranks it, and of its descendants only controls block it. */
export function markSurfaceMesh(mesh: THREE.Object3D, canvas: () => OcclusionCanvas): () => void {
  surfaces.set(mesh, canvas)
  return () => {
    surfaces.delete(mesh)
  }
}

// A mesh coplanar with a Surface, such as a decal or a backing card, hits the
// same ray at the same distance up to float32 rounding of the two world
// matrices. Float32 keeps about seven significant digits; 1e-4 of the
// distance leaves three orders of magnitude for the matrix products and is
// 0.1 mm at a metre, below any separation a reader could see. Ties go to the
// Surface.
const TIE = 1e-4

// Two raycasters that build a ray from the same pointer point agree to float64
// rounding, near 1e-15. A quarter-pixel pointer step across a 1280 px, 50°
// view turns the ray by about 2e-4 rad. 1e-9 accepts the first and never the
// second.
const SAME_RAY = 1e-9

/** Is a hit at `distance` strictly nearer than one at `than`, beyond a tie? */
export function isCloser(distance: number, than: number): boolean {
  return distance < than * (1 - TIE)
}

/** Is `object` on the pointer layers of the canvas that `surface` draws in? */
export function onPointerLayers(surface: THREE.Object3D, object: THREE.Object3D): boolean {
  const canvas = surfaces.get(surface)?.()
  return !canvas || canvas.raycaster.layers.test(object.layers)
}

// ── Reused mesh hits ─────────────────────────────────────────────────────
//
// A mesh's hits are kept with the inputs three's raycast reads, and reused
// while the ray and all of those inputs are unchanged. A pointer at rest asks
// along the same ray every frame (the pointer look, the deform replay, the
// native route), and a lab scene walked a 36,864-triangle model each
// time: 4.4 to 4.7 ms of a 7.4 to 7.9 ms script frame with nothing moving,
// against no raycast and 2.8 to 3.0 ms kept (10 Dec 2026, decisions.md #78). A mesh
// that moves, a pointer that moves, or a geometry, material or instance
// update reads the mesh again in the same call. Only a mesh whose raycast is
// three's own is reused, because an authored raycast can read anything.

interface MeshHits {
  readonly ray: THREE.Ray
  readonly near: number
  /** How far along the ray the raycast looked. */
  readonly reach: number
  readonly inputs: readonly unknown[]
  readonly hits: readonly THREE.Intersection[]
}

const meshHits = new WeakMap<THREE.Mesh, MeshHits>()

// The walk's own raycaster, so bounding `far` by the Surface's distance never
// touches a raycaster R3F or the gate owns. three's Mesh.raycast skips a mesh
// whose bounding sphere the ray enters beyond `far`, so a heavy mesh behind
// the Surface costs a sphere test, not its triangle loop.
const walker = new THREE.Raycaster()

function sameRay(a: THREE.Ray, b: THREE.Ray): boolean {
  const close = (x: number, y: number) => Math.abs(x - y) <= SAME_RAY * Math.max(1, Math.abs(x))
  const same = (u: THREE.Vector3, v: THREE.Vector3) => close(u.x, v.x) && close(u.y, v.y) && close(u.z, v.z)
  return same(a.origin, b.origin) && same(a.direction, b.direction)
}

/**
 * What three's raycast reads from `mesh` in three 0.186: its world matrix,
 * geometry, bounds, index, positions, draw range, groups and each material's
 * side, and for an InstancedMesh its instances. Null when it reads more: an
 * authored raycast, a SkinnedMesh's bones, or morph targets.
 */
function raycastInputs(mesh: THREE.Mesh): unknown[] | null {
  const { geometry, material } = mesh
  const instanced = mesh instanceof THREE.InstancedMesh
  if (
    mesh.raycast !== (instanced ? THREE.InstancedMesh : THREE.Mesh).prototype.raycast ||
    mesh.getVertexPosition !== THREE.Mesh.prototype.getVertexPosition ||
    geometry.morphAttributes.position
  ) return null
  const { index, groups, drawRange } = geometry
  const position = geometry.getAttribute('position')
  const data = position instanceof THREE.InterleavedBufferAttribute ? position.data : position
  const inputs: unknown[] = [
    ...mesh.matrixWorld.elements, geometry, index, index?.version, position, data?.version,
    drawRange.start, drawRange.count, groups, groups.length, geometry.boundingSphere, geometry.boundingBox,
  ]
  for (const one of Array.isArray(material) ? material : [material]) inputs.push(one, one?.side)
  if (instanced) inputs.push(mesh.count, mesh.instanceMatrix, mesh.instanceMatrix.version, mesh.boundingSphere)
  return inputs
}

function raycastMesh(mesh: THREE.Mesh, raycaster: THREE.Raycaster): readonly THREE.Intersection[] {
  const { ray, near, far } = raycaster
  const inputs = raycastInputs(mesh)
  const kept = inputs && meshHits.get(mesh)
  if (
    inputs && kept && kept.reach >= far && kept.near === near && sameRay(kept.ray, ray) &&
    kept.inputs.length === inputs.length && kept.inputs.every((input, i) => input === inputs[i])
  ) {
    return kept.hits.filter((hit) => hit.distance <= far)
  }
  const hits: THREE.Intersection[] = []
  mesh.raycast(raycaster, hits)
  // Read again after the raycast, which computes a missing bounding sphere.
  const after = inputs && raycastInputs(mesh)
  if (after) meshHits.set(mesh, { ray: ray.clone(), near, reach: far, inputs: after, hits })
  return hits
}

function hitIsVisible(mesh: THREE.Mesh, hit: THREE.Intersection): boolean {
  const { material } = mesh
  if (!Array.isArray(material)) return material.visible
  return material[hit.face?.materialIndex ?? 0]?.visible === true
}

function collect(object: THREE.Object3D, raycaster: THREE.Raycaster, out: THREE.Intersection[]): void {
  if (!object.visible) return
  if (!surfaces.has(object) && object instanceof THREE.Mesh && raycaster.layers.test(object.layers)) {
    for (const hit of raycastMesh(object, raycaster)) if (hitIsVisible(object, hit)) out.push(hit)
  }
  for (const child of object.children) collect(child, raycaster, out)
}

export function sceneRoot(object: THREE.Object3D): THREE.Object3D {
  let root = object
  while (root.parent) root = root.parent
  return root
}

function blockersUnder(root: THREE.Object3D, raycaster: THREE.Raycaster, layers: THREE.Layers, limit: number): readonly THREE.Intersection[] {
  walker.ray.copy(raycaster.ray)
  walker.near = raycaster.near
  walker.far = Math.min(raycaster.far, limit)
  walker.layers.mask = layers.mask
  walker.camera = raycaster.camera
  walker.params = raycaster.params
  const blockers: THREE.Intersection[] = []
  collect(root, walker, blockers)
  return blockers
}

/** Does `object` descend from `surface` with no control on the way? */
function isOrnamentOf(object: THREE.Object3D, surface: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (node === surface) return true
    const isControl = !surfaces.has(node) && hearsPointer(node)
    if (isControl) return false
  }
  return false
}

/**
 * Is the trusted pointer still where r3f last heard it? r3f's `events.update`
 * replays that event, and once the gate clears the canvas it goes stale. A
 * pointer that left a note over a mesh in front of it kept hovering the note as
 * that mesh turned away, and the relayed moves turned the scene (25 Nov 2026).
 */
export function pointerIsWhereR3fHeardIt(heard: { readonly clientX: number; readonly clientY: number } | null): boolean {
  const place = lastPointerPlace()
  return heard !== null && place !== null && heard.clientX === place.x && heard.clientY === place.y
}

/**
 * Does a visible mesh that is not a Surface stand strictly nearer than
 * `distance` along `raycaster`'s ray, in the scene `surface` belongs to?
 * Of the meshes that descend from `surface`, only its controls count.
 */
export function sceneMeshCovers(surface: THREE.Object3D, raycaster: THREE.Raycaster, distance: number): boolean {
  const limit = distance * (1 - TIE)
  const { layers } = surfaces.get(surface)?.().raycaster ?? raycaster
  for (const blocker of blockersUnder(sceneRoot(surface), raycaster, layers, limit)) {
    if (blocker.distance < limit && !isOrnamentOf(blocker.object, surface)) return true
  }
  return false
}

export interface ControlHit {
  /** The Surface the control stands on. */
  readonly surface: THREE.Object3D
  readonly hit: THREE.Intersection
}

/** Whether a control stands on `surface`, in the canvas's own scene. */
export function hasControl(canvas: Pick<RootState, 'internal' | 'previousRoot'>, surface: THREE.Object3D): boolean {
  if (canvas.previousRoot) return false
  return canvas.internal.interaction.some((object) =>
    !surfaces.has(object) && surfaceBelow(object) === surface && hearsPointer(object) && isShown(object))
}

function surfaceBelow(object: THREE.Object3D): THREE.Object3D | null {
  for (let node = object.parent; node; node = node.parent) if (surfaces.has(node)) return node
  return null
}

export type ControlScene = Pick<RootState, 'raycaster' | 'scene'> & { readonly internal: Pick<RootState['internal'], 'interaction'> }

/**
 * Every object with a handler that stands on a Surface, with that Surface. R3F
 * already lists every object with a handler, so a scene without controls
 * walks nothing here. A portal's objects are in the same list and answer to
 * the portal's own camera, so only those in the canvas's scene count.
 */
function* controlsIn(canvas: ControlScene): Generator<{ readonly object: THREE.Object3D; readonly surface: THREE.Object3D }> {
  for (const object of canvas.internal.interaction) {
    const surface = surfaces.has(object) ? null : surfaceBelow(object)
    const isInScene = surface !== null && sceneRoot(surface) === canvas.scene
    if (isInScene && hearsPointer(object) && isShown(object)) yield { object, surface }
  }
}

function collectMeshes(object: THREE.Object3D, layers: THREE.Layers, out: Set<THREE.Mesh>): void {
  if (!object.visible) return
  if (!surfaces.has(object) && object instanceof THREE.Mesh && layers.test(object.layers)) out.add(object)
  for (const child of object.children) collectMeshes(child, layers, out)
}

/** The meshes that a pointer can press a control by. */
export function controlMeshes(canvas: ControlScene): ReadonlySet<THREE.Mesh> {
  const meshes = new Set<THREE.Mesh>()
  for (const { object } of controlsIn(canvas)) collectMeshes(object, canvas.raycaster.layers, meshes)
  return meshes
}

/** The nearest hit on a control of any Surface along `raycaster`'s ray. */
export function nearestControl(canvas: ControlScene, raycaster: THREE.Raycaster): ControlHit | null {
  let nearest: ControlHit | null = null
  for (const { object, surface } of controlsIn(canvas)) {
    for (const hit of blockersUnder(object, raycaster, canvas.raycaster.layers, Infinity)) {
      if (!nearest || hit.distance < nearest.hit.distance) nearest = { surface, hit }
    }
  }
  return nearest
}
