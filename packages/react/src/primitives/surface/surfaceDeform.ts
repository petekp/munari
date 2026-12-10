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
// mechanism: the uv→content mapping (a plane's uv.y runs bottom→top,
// content runs top→down — the flip every bespoke copy had to know),
// the write into three's centered y-up local space, the upload flag,
// and the bounds reset (three caches boundingSphere on the first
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

/** Where a point of content stands, in content px. `z` defaults to 0. */
export interface SurfaceDeformPoint {
  x: number
  y: number
  z?: number
}

/** What the last `deformSurfaceGeometry` call left: the position version it
 *  wrote, and whether every content point stands where the flat plane puts it. */
export interface DeformReceipt {
  readonly version: number
  readonly flat: boolean
}

// decisions.md #35: the same tolerance /gpu's upload applies, so both
// bindings call the same bend flat.
const FLAT_TOLERANCE_PX = 1e-3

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
  place: (x: number, y: number, index: number) => SurfaceDeformPoint,
): boolean {
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv')
  if (!(position instanceof THREE.BufferAttribute) || !(uv instanceof THREE.BufferAttribute)) {
    throw new Error(
      'deformSurfaceGeometry needs plain position and uv attributes — ' +
        'an interleaved or missing attribute cannot be deformed in place',
    )
  }
  const [w, h] = size
  let flat = true
  let moved = false
  for (let i = 0; i < position.count; i++) {
    const x = uv.getX(i) * w
    const y = (1 - uv.getY(i)) * h
    const p = place(x, y, i)
    const z = p.z ?? 0
    const localX = p.x - w / 2
    const localY = h / 2 - p.y
    // Positions store float32, so a vertex that stands still compares equal
    // once rounded the same way.
    if (Math.fround(localX) !== position.getX(i) || Math.fround(localY) !== position.getY(i) || Math.fround(z) !== position.getZ(i)) {
      moved = true
      position.setXYZ(i, localX, localY, z)
    }
    if (flat) flat = Math.abs(p.x - x) <= FLAT_TOLERANCE_PX && Math.abs(p.y - y) <= FLAT_TOLERANCE_PX &&
      Math.abs(z) <= FLAT_TOLERANCE_PX
  }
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
