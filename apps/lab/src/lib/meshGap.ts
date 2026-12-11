// Mesh gap — how far a deformed Surface mesh draws its content from where
// the scene's law puts it.
//
// The law: a CPU deform places only a mesh's vertices. The GPU fills each
// triangle by blending its three corners linearly, so between vertices the
// mesh draws that blend, not the law. Wherever the law is not affine across
// a triangle (a lens spread, a roll, a funnel) the drawn content leaves the
// law by an amount that grows with the triangle's size.
//
// The fault: on 2026-12-09 the fisheye scene's two-column mesh drew glyph
// edges up to 1.1 CSS px off its law, as stepped ridges on every lens slope
// (fisheyeLaw.ts). A sweep of every deform scene the same day found six
// more meshes over the tolerance, from 0.40 px (the postcard's curl) to
// 1.27 px (the genie's looped drain), and one law, the review-note peel,
// that stepped by 1.6 px within its own surface, which no mesh can carry.
//
// Ownership: each scene owns its law, its pose range and the segment counts
// it sizes from them; this module owns the measure, the tolerance and the
// bound every cylinder roll shares. deformMeshes.test.ts holds every scene
// that deforms a mesh to the tolerance.

import type { SurfaceSegmentAxis } from '@petepetrash/munari/gpu'

/** A placed point, in the same px as the content. `z` defaults to 0. */
export interface MeshPoint {
  readonly x: number
  readonly y: number
  readonly z?: number
}

/**
 * A deform law: content point (x, y), in px from the content's top left,
 * to where the mesh draws it. Inside a triangle, `vertex` is the
 * triangle's first corner, so a law that picks a rigid panel by vertex
 * index reads the same panel for every point of it.
 */
export type MeshPlace = (x: number, y: number, vertex: number) => MeshPoint

/**
 * The most a deformed mesh may misplace content, in CSS px: a quarter
 * device pixel at DPR 2. Judged 2026-12-09 from headless Chrome 159
 * captures at DPR 2 of the fisheye scene's slope rows, at meshes this
 * module's measure puts at 0.28, 0.14 and 0.10 px: the first still wobbled
 * glyph stems, the other two drew them straight.
 */
export const MESH_TOLERANCE_PX = 1 / 8

// Where each triangle is sampled, as barycentric weights: its corners, its
// edge midpoints and its centroid. A quadratic law with no curvature along
// one of a triangle's directions peaks at an edge midpoint. Curved along
// all three, as a roll at a slant to the grid is, it can peak inside: for
// x² + y² on an equilateral triangle of side s, s²/3 at the centroid
// against s²/4 at a midpoint.
const BARYCENTRIC_SAMPLES = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.5, 0.5, 0], [0.5, 0, 0.5], [0, 0.5, 0.5], [1 / 3, 1 / 3, 1 / 3]] as const

/**
 * The largest distance, in 3D, between where `place` puts a content point
 * and where the triangles draw it. `corners` holds each vertex's content
 * (x, y), flattened; `triangles` holds vertex indices, three per triangle.
 */
export function largestTriangleGap(
  corners: ArrayLike<number>,
  triangles: ArrayLike<number>,
  place: MeshPlace,
): number {
  const content: MeshPoint[] = []
  for (let v = 0; v * 2 + 1 < corners.length; v++) content.push({ x: corners[v * 2] ?? 0, y: corners[v * 2 + 1] ?? 0 })
  const placed = content.map((p, v) => place(p.x, p.y, v))
  const vertex = (t: number) => {
    const v = triangles[t] ?? -1
    const c = content[v]
    const p = placed[v]
    if (!c || !p) throw new Error(`largestTriangleGap: triangle ${Math.floor(t / 3)} names vertex ${v} of ${content.length}`)
    return { v, c, p }
  }
  let largest = 0
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const corner = [vertex(t), vertex(t + 1), vertex(t + 2)] as const
    for (const weights of BARYCENTRIC_SAMPLES) {
      const blend = (of: (k: 0 | 1 | 2) => number) => weights[0] * of(0) + weights[1] * of(1) + weights[2] * of(2)
      const law = place(blend((k) => corner[k].c.x), blend((k) => corner[k].c.y), corner[0].v)
      const dx = law.x - blend((k) => corner[k].p.x)
      const dy = law.y - blend((k) => corner[k].p.y)
      const dz = (law.z ?? 0) - blend((k) => corner[k].p.z ?? 0)
      largest = Math.max(largest, Math.hypot(dx, dy, dz))
    }
  }
  return largest
}

/** One axis's vertex offsets in px: a count of equal cells or the cuts between cells, as Surface's `segments` takes them. */
function axisTicks(axis: SurfaceSegmentAxis, side: number): number[] {
  const cuts = Array.isArray(axis) ? axis : Array.from({ length: Number(axis) - 1 }, (_, i) => (i + 1) / Number(axis))
  return [0, ...cuts.map((cut) => cut * side), side]
}

/**
 * The gap of a `size` plane cut into `segments` columns and rows. Each
 * cell is measured split along both diagonals, so the result holds for
 * any renderer's triangulation.
 */
export function largestMeshGap(
  size: readonly [number, number],
  segments: readonly [SurfaceSegmentAxis, SurfaceSegmentAxis],
  place: MeshPlace,
): number {
  const xs = axisTicks(segments[0], size[0])
  const ys = axisTicks(segments[1], size[1])
  const columns = xs.length - 1
  const rows = ys.length - 1
  const corners: number[] = []
  for (const y of ys) for (const x of xs) corners.push(x, y)
  const triangles: number[] = []
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const topLeft = row * (columns + 1) + column
      const topRight = topLeft + 1
      const bottomLeft = topLeft + columns + 1
      const bottomRight = bottomLeft + 1
      triangles.push(topLeft, bottomLeft, topRight, topRight, bottomLeft, bottomRight)
      triangles.push(topLeft, bottomLeft, bottomRight, topLeft, bottomRight, topRight)
    }
  }
  return largestTriangleGap(corners, triangles, place)
}

/**
 * Segment counts for a `size` plane that rolls around cylinders of radius
 * `minRadius` or wider, in any direction. A triangle spanning Δ px across
 * the roll misses the arc by its sagitta, Δ²/(8r); a square cell of side c
 * spans at most c·√2 in any direction, so c = 2·√(r·tolerance) keeps every
 * triangle within MESH_TOLERANCE_PX.
 */
export function cylinderMeshSegments(size: readonly [number, number], minRadius: number): [number, number] {
  if (!(minRadius > 0)) throw new Error(`cylinderMeshSegments: minRadius must be positive, got ${minRadius}`)
  const cell = 2 * Math.sqrt(minRadius * MESH_TOLERANCE_PX)
  return [Math.max(1, Math.ceil(size[0] / cell)), Math.max(1, Math.ceil(size[1] / cell))]
}
