// Surface deformation — bending a presented Surface so the hand and the
// eye agree.
//
// The law: a Surface may be deformed only by moving its geometry's
// vertices. three raycasts CPU geometry, so a vertex moved here is a
// vertex the pointer laws can find — the hit's interpolated uv rides the
// vertices and names the correct source pixel on any bend. A vertex
// shader bends only the pixels: the raycast keeps hitting the flat
// plane, and every relayed event lands off by exactly the displacement
// (measured 2026-08-20, instruments/fisheye-pointer: 60px at that
// scene's lens rim, more than one of its 44px rows). Before this
// helper, the correct pattern lived as a convention copied between two
// lab scenes; a consumer who reached for a shader instead got flat-pose
// hit testing with nothing anywhere saying so.
//
// Ownership: the caller owns the law — where each point of content
// stands, expressed in the content's own coordinates (px, origin
// top-left, y down, the DOM's convention). This helper owns the
// three.js side of the mechanism: the upload flag and the bounds reset
// (surfaceDeformLaw.ts owns the uv→content mapping and the write into the
// centred y-up plane, for both bindings) (three caches boundingSphere on the first
// raycast and never invalidates it when positions change; a stale
// sphere rejects rays at a deformation's grown edges before uv routing
// even runs). It also records a receipt per geometry: a scene reaches its
// geometry by a mesh ref, not always by a custom `geometry` prop
// (Slider.tsx deforms the default plane this way), so "is this geometry
// bent" cannot be read off the prop — only off the geometry instance
// itself, which is what the pointer route law (`pointerRoute.ts`'s
// `planar` condition) needs to know a matrix3d can no longer express this
// Surface's pose. The receipt says whether the last call left the plane
// flat, by the /gpu binding's measure (decisions.md #35): no content point
// moved more than a thousandth of a pixel. Until 5 Dec 2026 the record was a
// flag never cleared, so a Surface laid flat again relayed on three.js and
// took the native route on /gpu.
//
// A call that moves no vertex leaves the position version where it was, so
// nothing keyed on it reruns: the upload, the bounds reset, SurfaceMesh's
// pointer re-route, and a scene's normals. Until 9 Dec 2026 every call bumped
// it, and the review-notes scene at rest spent 1.8 ms more script per frame
// (8.97 against 7.18 ms, probe:review-notes-occlusion on m2).

import * as THREE from 'three'
import { deformPlanePositions, type SurfaceDeformPlace } from './surfaceDeformLaw'

export type { SurfaceDeformPoint } from './surfaceDeformLaw'

/** What the last `deformSurfaceGeometry` call left: the position version it
 *  wrote, and whether every content point stands where the flat plane puts it. */
export interface DeformReceipt {
  readonly version: number
  readonly flat: boolean
}

// Keyed by the geometry instance, however the caller reached it, so a bend
// survives a presenter swap.
const receipts = new WeakMap<THREE.BufferGeometry, DeformReceipt>()

/**
 * Move a Surface geometry's vertices to `place`'s answer, per frame, and
 * return whether any vertex moved. A call that moves none leaves the
 * position attribute's `version` unchanged, so derived work, such as
 * normals, can skip it.
 *
 * `place` receives each vertex's content position (px, origin top-left,
 * y down) and its index, and returns where that content point stands in
 * the same coordinates. Call it from a frame loop with the current
 * deformation; an identity `place` restores the flat plane. The
 * geometry must carry plain (non-interleaved) `position` and `uv`
 * attributes — every geometry a Surface presents does.
 */
export function deformSurfaceGeometry(
  geometry: THREE.BufferGeometry,
  size: readonly [number, number],
  place: SurfaceDeformPlace,
): boolean {
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  if (!(position instanceof THREE.BufferAttribute) || !(uv instanceof THREE.BufferAttribute) ||
    !(position.array instanceof Float32Array) || !(uv.array instanceof Float32Array)) {
    throw new Error(
      'deformSurfaceGeometry needs plain float32 position and uv attributes — ' +
        'an interleaved, quantized or missing attribute cannot be deformed in place',
    )
  }
  const { moved, flat } = deformPlanePositions(position.array, uv.array, position.count, size, place)
  if (moved) {
    position.needsUpdate = true
    geometry.boundingSphere = null
  }
  receipts.set(geometry, { version: position.version, flat })
  return moved
}

/** The receipt the last `deformSurfaceGeometry` call left on `geometry`, if any. */
export function deformReceipt(geometry: THREE.BufferGeometry): DeformReceipt | null {
  return receipts.get(geometry) ?? null
}
