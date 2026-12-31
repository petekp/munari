// Scene occlusion of a Surface hit — a nearer visible object that is not a
// Surface takes the pointer from the Surface behind it (decisions.md #78).
//
// The law: a ray hit on a Surface counts only when no other object is strictly
// nearer along the same ray. A THREE.Mesh blocks (InstancedMesh and
// SkinnedMesh included). A Sprite, Points, a Line or any other object with a
// raycast of its own blocks only when it, or a group around it, hears the pointer:
// React Three Fiber gives it the press, so the card must not have it too. An
// object blocks only on the layers of the canvas's R3F raycaster, whichever
// route asks, and only where three draws it: one hidden by its own or an
// ancestor's `visible = false` is skipped, because three's Raycaster tests layers and
// never visibility, and so is a hit on a material, or a material group, with
// `visible: false`. Opacity and `colorWrite` do not count, so a fully
// transparent mesh is a hit proxy that blocks. A Surface's own child blocks it
// only as part of a control (surfaceControls.ts), so an overlay drawn as a
// child does not. A control in a tie with its own Surface takes the pointer, as
// one drawn flat on the card. A mesh whose `raycast` is a no-op never
// intersects, which is how a scene opts a prop out.
//
// The fault: until 0.6.0 only meshes with R3F handlers that stopped
// propagation could block. CanvasPointerGate raycast Surface meshes alone,
// and R3F delivers only to objects with handlers, so a press on a model's
// spout focused the HTML note wrapped behind it (23 Nov 2026). The native route
// had no occlusion check at all. A Sprite, Points or Line with a handler, and a
// control within a tie, still pressed the card's HTML as well (31 Dec 2026).
//
// Ownership: useSurfacePointerRegion marks each Surface mesh. Its hit region
// (surfaceHitRegion.ts) asks `sceneCovers`, and every relay consumer (the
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

export const isSurfaceMesh = (object: THREE.Object3D): boolean => surfaces.has(object)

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
// Surface, or to a control that stands on it.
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

// ── Reused hits ──────────────────────────────────────────────────────────
//
// An object's hits are kept with the inputs three's raycast reads, and reused
// while the ray and all of those inputs are unchanged. A pointer at rest asks
// along the same ray every frame (the pointer look, the deform replay, the
// native route), and a lab scene walked a 36,864-triangle model each
// time: 4.4 to 4.7 ms of a 7.4 to 7.9 ms script frame with nothing moving,
// against no raycast and 2.8 to 3.0 ms kept (10 Dec 2026, decisions.md #78). A mesh
// that moves, a pointer that moves, or a geometry, material or instance
// update reads the mesh again in the same call. Only a mesh whose raycast is
// three's own is reused, because an authored raycast can read anything.

/** An object whose raycast tests each triangle, segment or point. */
type Drawable = THREE.Mesh | THREE.Line | THREE.Points

interface KeptHits {
  readonly ray: THREE.Ray
  readonly near: number
  /** How far along the ray the raycast looked. */
  readonly reach: number
  readonly inputs: readonly unknown[]
  readonly hits: readonly THREE.Intersection[]
}

const keptHits = new WeakMap<Drawable, KeptHits>()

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
 * What three's raycast reads from `object` in three 0.186: its world matrix,
 * geometry, bounds, index, positions, draw range, groups and each material's
 * side, for an InstancedMesh its instances, and for Points and a Line the reach
 * around each. Null when it reads more: an authored raycast, a SkinnedMesh's
 * bones, or morph targets.
 */
function raycastInputs(object: Drawable, { params }: THREE.Raycaster): unknown[] | null {
  const { geometry, material } = object
  const instanced = object instanceof THREE.InstancedMesh
  const kind = [THREE.InstancedMesh, THREE.Mesh, THREE.Line, THREE.Points].find((one) => object instanceof one)
  const hasOwnVertices = object instanceof THREE.Mesh && object.getVertexPosition !== THREE.Mesh.prototype.getVertexPosition
  if (object.raycast !== kind?.prototype.raycast || hasOwnVertices || geometry.morphAttributes.position) return null
  const { index, groups, drawRange } = geometry
  const position = geometry.getAttribute('position')
  const data = position instanceof THREE.InterleavedBufferAttribute ? position.data : position
  const inputs: unknown[] = [
    ...object.matrixWorld.elements, geometry, index, index?.version, position, data?.version,
    drawRange.start, drawRange.count, groups, groups.length, geometry.boundingSphere, geometry.boundingBox,
  ]
  if (object instanceof THREE.Line) inputs.push(params.Line.threshold)
  if (object instanceof THREE.Points) inputs.push(params.Points.threshold)
  for (const one of Array.isArray(material) ? material : [material]) inputs.push(one, one?.side)
  if (instanced) inputs.push(object.count, object.instanceMatrix, object.instanceMatrix.version, object.boundingSphere)
  return inputs
}

function raycastDrawable(object: Drawable, raycaster: THREE.Raycaster): readonly THREE.Intersection[] {
  const { ray, near, far } = raycaster
  const inputs = raycastInputs(object, raycaster)
  const kept = inputs && keptHits.get(object)
  if (
    inputs && kept && kept.reach >= far && kept.near === near && sameRay(kept.ray, ray) &&
    kept.inputs.length === inputs.length && kept.inputs.every((input, i) => input === inputs[i])
  ) {
    return kept.hits.filter((hit) => hit.distance <= far)
  }
  const hits: THREE.Intersection[] = []
  object.raycast(raycaster, hits)
  // Read again after the raycast, which computes a missing bounding sphere.
  const after = inputs && raycastInputs(object, raycaster)
  if (after) keptHits.set(object, { ray: ray.clone(), near, reach: far, inputs: after, hits })
  return hits
}

const isDrawable = (object: THREE.Object3D): object is Drawable =>
  object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points

/** Has the part of `object` that `hit` is on a visible material? An object with no material of its own counts as visible. */
function hitIsVisible(object: THREE.Object3D, hit: THREE.Intersection): boolean {
  if (!isDrawable(object) && !(object instanceof THREE.Sprite)) return true
  const { material } = object
  if (!Array.isArray(material)) return material.visible
  return material[hit.face?.materialIndex ?? 0]?.visible === true
}

/** Is `hit` on a child of a Surface that three does not draw? */
export function isUndrawnChildHit(hit: THREE.Intersection): boolean {
  const { object } = hit
  if (surfaces.has(object) || !surfaceBelow(object)) return false
  return !isShown(object) || !hitIsVisible(object, hit)
}

/** Does `object`, or a group between it and its Surface or scene, hear the pointer? */
function isHeard(object: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = object; node && !surfaces.has(node); node = node.parent) if (hearsPointer(node)) return true
  return false
}

function canBlock(object: THREE.Object3D, { camera }: THREE.Raycaster): boolean {
  if (surfaces.has(object)) return false
  if (object instanceof THREE.Mesh) return true
  // three's Sprite faces the camera, and its raycast throws without one.
  if (object instanceof THREE.Sprite && !camera) return false
  // three's groups, bones and lights keep the raycast that hits nothing.
  return object.raycast !== THREE.Object3D.prototype.raycast && isHeard(object)
}

function raycastObject(object: THREE.Object3D, raycaster: THREE.Raycaster): readonly THREE.Intersection[] {
  if (isDrawable(object)) return raycastDrawable(object, raycaster)
  const hits: THREE.Intersection[] = []
  object.raycast(raycaster, hits)
  return hits
}

function collect(object: THREE.Object3D, raycaster: THREE.Raycaster, out: THREE.Intersection[]): void {
  if (!object.visible) return
  if (raycaster.layers.test(object.layers) && canBlock(object, raycaster)) {
    for (const hit of raycastObject(object, raycaster)) {
      // An LOD answers with the hits of one level, which three may not be drawing.
      const isDrawn = hit.object === object || isShown(hit.object)
      if (isDrawn && !surfaces.has(hit.object) && hitIsVisible(hit.object, hit)) out.push(hit)
    }
  }
  for (const child of object.children) collect(child, raycaster, out)
}

export function sceneRoot(object: THREE.Object3D): THREE.Object3D {
  let root = object
  while (root.parent) root = root.parent
  return root
}

// A Surface's own raycast asks what covers it. An LOD in the walk raycasts the level
// it shows, so a Surface that is a level would ask again without end.
let isWalking = false

function blockersUnder(root: THREE.Object3D, raycaster: THREE.Raycaster, layers: THREE.Layers, limit: number): readonly THREE.Intersection[] {
  if (isWalking) return []
  walker.ray.copy(raycaster.ray)
  walker.near = raycaster.near
  walker.far = Math.min(raycaster.far, limit)
  walker.layers.mask = layers.mask
  walker.camera = raycaster.camera
  walker.params = raycaster.params
  const blockers: THREE.Intersection[] = []
  isWalking = true
  try {
    collect(root, walker, blockers)
  } finally {
    isWalking = false
  }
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
 * Does a visible object that is not a Surface stand strictly nearer than
 * `distance` along `raycaster`'s ray, in the scene `surface` belongs to?
 * Of the objects that descend from `surface`, only its controls count, and a
 * tie is enough for them.
 */
export function sceneCovers(surface: THREE.Object3D, raycaster: THREE.Raycaster, distance: number): boolean {
  const { layers } = surfaces.get(surface)?.().raycaster ?? raycaster
  return blockersUnder(sceneRoot(surface), raycaster, layers, distance * (1 + TIE)).some((blocker) =>
    (isCloser(blocker.distance, distance) || surfaceBelow(blocker.object) === surface) && !isOrnamentOf(blocker.object, surface))
}

export interface ControlHit {
  /** The Surface the control stands on. */
  readonly surface: THREE.Object3D
  readonly hit: THREE.Intersection
}

/** Does a visible object that is not a Surface stand strictly nearer than the control along `raycaster`'s ray? */
export function sceneCoversControl({ surface, hit: { distance } }: ControlHit, raycaster: THREE.Raycaster): boolean {
  const { layers } = surfaces.get(surface)?.().raycaster ?? raycaster
  return blockersUnder(sceneRoot(surface), raycaster, layers, distance).some((blocker) =>
    isCloser(blocker.distance, distance) && !isOrnamentOf(blocker.object, surface))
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

/**
 * The nearest hit on a control of any Surface along `raycaster`'s ray. R3F
 * already lists every object with a handler, so a scene without controls
 * raycasts nothing here. A portal's objects are in the same list and answer to
 * the portal's own camera, so only those in the canvas's scene count.
 */
export function nearestControl(canvas: Pick<RootState, 'raycaster' | 'internal' | 'scene'>, raycaster: THREE.Raycaster): ControlHit | null {
  let nearest: ControlHit | null = null
  for (const object of canvas.internal.interaction) {
    const surface = surfaces.has(object) ? null : surfaceBelow(object)
    const isInScene = surface !== null && sceneRoot(surface) === canvas.scene
    if (!isInScene || !hearsPointer(object) || !isShown(object)) continue
    for (const hit of blockersUnder(object, raycaster, canvas.raycaster.layers, Infinity)) {
      if (!nearest || hit.distance < nearest.hit.distance) nearest = { surface, hit }
    }
  }
  return nearest
}
