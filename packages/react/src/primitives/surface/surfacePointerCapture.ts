// Captured pointer place — where on a Surface's content a pressed pointer is,
// wherever the ray now points.
//
// The law: a press that reached Surface content keeps hearing its pointer
// until release, as `setPointerCapture` keeps an element hearing it on the
// page. React Three Fiber's capture keeps delivering the events, but each one
// carries the intersection from the press, so its uv stands still. Before
// this, a Knobs dial drag froze when the hand left the slab (15 Dec 2026):
// the ray missed the mesh and no move reached the dial.
//
// Each captured move casts the event's current ray at the mesh. A hit gives
// its uv and remembers its triangle. A miss continues on the plane of the
// last triangle hit: the ray meets that plane, and the triangle's own uv map,
// extended past its edges, gives the place. On a flat Surface this is the
// exact plane the content lies on, so a point past the slab's edge maps to a
// point past the content's edge. A curved geometry continues on the tangent
// plane where the pointer left it.
//
// The cast is the geometry's (or an authored raycast), not the Surface hit
// region: capture holds through clear glass, `pointerEvents="content"` holes
// and nearer scene meshes, as page capture holds over other elements.
//
// Ownership: SurfaceMesh begins a capture on a press that reached content
// and ends it with the press; useSurfacePointerCapture holds the capture and
// answers each event's uv. The relay forwards what it returns.

import { useMemo, useRef, type RefObject } from 'react'
import * as THREE from 'three'
import type { Intersection, ThreeEvent } from '@react-three/fiber'
import type { ForwardPointerSample } from '@munari/core'
import { captureR3fPointer } from '../r3fPointerCapture'
import { useLatest } from '../useLatest'

export interface CapturedTriangle {
  a: number
  b: number
  c: number
}

/**
 * Where a captured press last was: the triangle of its newest hit, and its
 * newest uv. `capturedUv` updates both in place.
 */
export interface CapturedPlace {
  face: CapturedTriangle | null
  uv: { u: number; v: number } | null
}

const raycaster = new THREE.Raycaster()
const hits: THREE.Intersection[] = []
const triangle = new THREE.Triangle()
const plane = new THREE.Plane()
const point = new THREE.Vector3()
const uvA = new THREE.Vector2()
const uvB = new THREE.Vector2()
const uvC = new THREE.Vector2()
const uvOut = new THREE.Vector2()

function readTriangle(mesh: THREE.Mesh, face: CapturedTriangle): boolean {
  const position = mesh.geometry.getAttribute('position')
  const uv = mesh.geometry.getAttribute('uv')
  if (!position || !uv) return false
  const count = Math.min(position.count, uv.count)
  if (face.a >= count || face.b >= count || face.c >= count) return false
  // getVertexPosition applies morph targets and skinning, as three's own
  // raycast does, so the plane continues the surface the last hit was on.
  mesh.getVertexPosition(face.a, triangle.a).applyMatrix4(mesh.matrixWorld)
  mesh.getVertexPosition(face.b, triangle.b).applyMatrix4(mesh.matrixWorld)
  mesh.getVertexPosition(face.c, triangle.c).applyMatrix4(mesh.matrixWorld)
  uvA.set(uv.getX(face.a), uv.getY(face.a))
  uvB.set(uv.getX(face.b), uv.getY(face.b))
  uvC.set(uv.getX(face.c), uv.getY(face.c))
  return true
}

/**
 * The uv of `ray` on `mesh` for a captured pointer. A ray that misses the
 * mesh continues on the plane of the last triangle hit. Where it has no place
 * on that plane, because it runs parallel to it or points away from it, the
 * press stays at its newest uv, which is null only before any place is known.
 */
export function capturedUv(
  mesh: THREE.Mesh,
  ray: THREE.Ray,
  cast: THREE.Object3D['raycast'],
  last: CapturedPlace,
): { u: number; v: number } | null {
  raycaster.ray.copy(ray)
  hits.length = 0
  cast.call(mesh, raycaster, hits)
  hits.sort((x, y) => x.distance - y.distance)
  const hit = hits.find((candidate) => candidate.uv)
  hits.length = 0
  if (hit?.uv) {
    if (hit.face) last.face = { a: hit.face.a, b: hit.face.b, c: hit.face.c }
    last.uv = { u: hit.uv.x, v: hit.uv.y }
    return last.uv
  }
  const onPlane =
    last.face !== null &&
    readTriangle(mesh, last.face) &&
    ray.intersectPlane(triangle.getPlane(plane), point) !== null &&
    THREE.Triangle.getInterpolation(point, triangle.a, triangle.b, triangle.c, uvA, uvB, uvC, uvOut) !== null
  if (onPlane) last.uv = { u: uvOut.x, v: uvOut.y }
  return last.uv
}

type ContentUv = { u: number; v: number }

/**
 * The Surface's own hit in `e`. R3F passes a child's event up to the Surface
 * with the child's hit in it, whose uv is a place on the child. The event also
 * lists every other hit along the ray. The Surface's is missing where a control
 * covers it or a child reaches past its edge.
 */
function ownHit(e: ThreeEvent<PointerEvent>): Intersection | undefined {
  return e.intersections.find((hit) => hit.object === e.eventObject)
}

/** The capture of a Surface's relayed press, as SurfaceMesh drives it. */
export interface SurfacePointerCapture {
  /** Capture the press `e`, which reached content at `uv`, to the mesh. */
  begin(e: ThreeEvent<PointerEvent>, uv: ContentUv): void
  /** End the capture, if one is held. */
  release(): void
  /** Whether a press holds its pointer now. */
  held(): boolean
  /** The uv of `e` on the content: the captured place for the pressed pointer, else the Surface's own hit. Null where the Surface has none. */
  uvOf(e: ThreeEvent<PointerEvent>): ContentUv | null
}

export function useSurfacePointerCapture(
  meshRef: RefObject<THREE.Mesh | null>,
  pressedRef: RefObject<ForwardPointerSample | null>,
  authoredRaycast: THREE.Object3D['raycast'] | undefined,
): SurfacePointerCapture {
  const castRef = useLatest(authoredRaycast)
  const captureRef = useRef<{ release: () => void; last: CapturedPlace } | null>(null)
  return useMemo(() => {
    const release = () => {
      captureRef.current?.release()
      captureRef.current = null
    }
    return {
      begin(e, uv) {
        release()
        const hit = ownHit(e)?.face
        const face = hit ? { a: hit.a, b: hit.b, c: hit.c } : null
        captureRef.current = { release: captureR3fPointer(e), last: { face, uv } }
      },
      release,
      held: () => captureRef.current !== null,
      uvOf(e) {
        const capture = captureRef.current
        const mesh = meshRef.current
        if (capture && mesh && pressedRef.current?.pointerId === e.nativeEvent.pointerId) {
          return capturedUv(mesh, e.ray, castRef.current ?? THREE.Mesh.prototype.raycast, capture.last)
        }
        const uv = ownHit(e)?.uv
        return uv ? { u: uv.x, v: uv.y } : null
      },
    }
  }, [meshRef, pressedRef, castRef])
}
