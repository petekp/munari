// Surface deform law — where a deform's content point lands on a Surface's
// plane, for both bindings.
//
// The law: `place` receives each vertex's content position (px, origin
// top-left, y down, the DOM's convention) and returns where that content
// point stands in the same coordinates (decisions.md #35). The plane stores
// positions centred on the box with y up, so the law owns the uv-to-content
// flip and the write back. A vertex whose rounded float32 position is
// unchanged is not written, and the write reports whether every content
// point stands within FLAT_TOLERANCE_PX of where the flat plane puts it.
//
// The fault: until 11 Dec 2026 the /gpu binding passed `place` centred,
// y-up pixels while decisions.md #35 promised content pixels on both, so
// every /gpu scene converted by hand and a law written for one binding bent
// the wrong way on the other (review G1).
//
// Ownership: this module owns the mapping and the flat measure. Each binding
// owns its attribute storage: surfaceDeform.ts flags the three.js attribute
// for upload, and gpu/surfacePlane.ts writes the GPU buffer.

/** Where a point of content stands, in content px. `z` defaults to 0. */
export interface SurfaceDeformPoint {
  readonly x: number
  readonly y: number
  readonly z?: number
}

/** Places one content point: its position in content px and its vertex index. */
export type SurfaceDeformPlace = (x: number, y: number, index: number) => SurfaceDeformPoint

// A thousandth of a CSS pixel: far below a visible offset or a pointer hit
// error, and above the float32 rounding between a built plane and a deform()
// that places every vertex back at rest (under 3e-4 px on a 4000 px Surface).
export const FLAT_TOLERANCE_PX = 1e-3

/** What one deform write did to a plane. */
export interface SurfaceDeformWrite {
  /** Whether any vertex's stored position changed. */
  readonly moved: boolean
  /** Whether every content point stands within FLAT_TOLERANCE_PX of the flat plane. */
  readonly flat: boolean
}

/**
 * Write `place`'s answer into `positions` (xyz per vertex, centred, y up)
 * for each vertex's `uvs` pair (u left to right, v bottom to top over a
 * `size` box). `beforeWrite` runs once, before the first position that
 * changes is written.
 */
export function deformPlanePositions(
  positions: Float32Array,
  uvs: ArrayLike<number>,
  vertexCount: number,
  size: readonly [number, number],
  place: SurfaceDeformPlace,
  beforeWrite?: () => void,
): SurfaceDeformWrite {
  const w = size[0]
  const h = size[1]
  const hw = w * 0.5
  const hh = h * 0.5
  let moved = false
  let flat = true
  for (let i = 0; i < vertexCount; i++) {
    const ui = i * 2
    const x = (uvs[ui] ?? 0) * w
    const y = (1 - (uvs[ui + 1] ?? 0)) * h
    const p = place(x, y, i)
    const px = p.x
    const py = p.y
    const z = p.z ?? 0
    const localX = Math.fround(px - hw)
    const localY = Math.fround(hh - py)
    const localZ = Math.fround(z)
    const pi = i * 3
    if (positions[pi] !== localX || positions[pi + 1] !== localY || positions[pi + 2] !== localZ) {
      if (!moved) beforeWrite?.()
      moved = true
      positions[pi] = localX
      positions[pi + 1] = localY
      positions[pi + 2] = localZ
    }
    if (flat) flat = Math.abs(px - x) <= FLAT_TOLERANCE_PX && Math.abs(py - y) <= FLAT_TOLERANCE_PX && Math.abs(z) <= FLAT_TOLERANCE_PX
  }
  return { moved, flat }
}
