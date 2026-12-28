// Mesh law — how a sample's flat Surface is cut into cells, and how its box is
// drawn onto round corners or a disc.
//
// The law: a finish takes its light from the bent mesh and blends it across a
// curve, but keeps each side of a crease apart. A crease has to follow the
// mesh's rows or columns, or it breaks into teeth.
// A shape keeps its outline on the Surface's own box, except where its raised
// parts lean out in perspective. The page can lay a sample out by its box.
//
// Heights are shares of the sample's size, so a shape looks the same in every
// window. A slab is the exception: its thickness and rounding are in px.
//
// Glass takes no light from its mesh. A glass sample is flat, and its relief
// is the finish's `edge`.
//
// Ownership: the shapes are in materialsBlockLaw.ts, materialsRoundLaw.ts,
// materialsRodLaw.ts and materialsSheetLaw.ts. materialsCuts.ts picks one for
// each material, and materialsTable.css its size.

import type { SurfaceDeformPoint } from '@petepetrash/munari/gpu'

export interface SampleShape {
  /** The mesh's cuts across and down, as shares of its box between its edges. */
  readonly segments: readonly [across: readonly number[], down: readonly number[]]
  /** Where the content point (`x`, `y`) of a `width` by `height` box stands, in px. */
  readonly place: (x: number, y: number, width: number, height: number) => SurfaceDeformPoint
}

export const QUARTER_TURN = Math.PI / 2

/** The cuts of `cells` even cells. */
export function even(cells: number): readonly number[] {
  return Array.from({ length: cells - 1 }, (_, i) => (i + 1) / cells)
}

/** The cuts of a mesh in parts: each part ends at `to`, a share of the whole, and holds `cells` even cells. */
export function parts(...ends: readonly (readonly [to: number, cells: number])[]): readonly number[] {
  let from = 0
  const cuts = ends.flatMap(([to, cells]) => {
    const start = from
    from = to
    return Array.from({ length: cells }, (_, i) => start + ((to - start) * (i + 1)) / cells)
  })
  return cuts.slice(0, -1)
}

// The share of a mesh, at each edge, whose cells are packed closer.
const EDGE_SHARE = 0.17

/** `side` cuts at each edge, packed by the power `packing`, with `middle` even cells between them. */
export function edged(middle: number, side = 18, packing = 1.7): readonly number[] {
  const edge = Array.from({ length: side }, (_, i) => EDGE_SHARE * ((i + 1) / side) ** packing)
  const between = Array.from({ length: middle - 1 }, (_, i) => EDGE_SHARE + ((1 - 2 * EDGE_SHARE) * (i + 1)) / middle)
  return [...edge, ...between, ...edge.map((cut) => 1 - cut).reverse()]
}

/** Moves a point so that the mesh's edge cells, an `EDGE_SHARE` of `size`, cover `side` px. */
export function withSide(at: number, size: number, side: number): number {
  const share = at / size
  const toEdge = Math.min(share, 1 - share)
  const from = toEdge < EDGE_SHARE ? (toEdge / EDGE_SHARE) * side : side + ((toEdge - EDGE_SHARE) / (0.5 - EDGE_SHARE)) * (size / 2 - side)
  return share < 0.5 ? from : size - from
}

/**
 * Where a point of a box stands once the box's square corners are drawn onto round ones.
 * The mesh's outer cells then follow the round corner. A corner cut across cells is a row of ticks.
 */
export function onRoundCorners(x: number, y: number, width: number, length: number, corner: number): readonly [x: number, y: number] {
  const fromX = x - width / 2
  const fromY = y - length / 2
  const overX = (Math.abs(fromX) - (width / 2 - corner)) / corner
  const overY = (Math.abs(fromY) - (length / 2 - corner)) / corner
  if (overX <= 0 || overY <= 0) return [x, y]
  const outX = width / 2 - corner + corner * overX * Math.sqrt(1 - (overY * overY) / 2)
  const outY = length / 2 - corner + corner * overY * Math.sqrt(1 - (overX * overX) / 2)
  return [width / 2 + Math.sign(fromX) * outX, length / 2 + Math.sign(fromY) * outY]
}

/**
 * Where a point of a square, from -1 to 1 on each axis, stands on the unit disc:
 * its direction from the middle, and how far out. The square's outline becomes
 * the circle, so a round shape's steep rim follows the mesh's cells.
 */
export function onDisc(across: number, down: number): readonly [x: number, y: number, out: number] {
  const x = across * Math.sqrt(1 - (down * down) / 2)
  const y = down * Math.sqrt(1 - (across * across) / 2)
  const out = Math.min(1, Math.hypot(x, y))
  return out < 1e-6 ? [0, 0, 0] : [x / out, y / out, out]
}

/** How far a point is inside a rounded rectangle, in the units given. It is 0 on the outline and outside it. */
export function depthInside(x: number, y: number, width: number, length: number, corner: number): number {
  const overX = Math.abs(x - width / 2) - (width / 2 - corner)
  const overY = Math.abs(y - length / 2) - (length / 2 - corner)
  const outside = Math.hypot(Math.max(0, overX), Math.max(0, overY)) + Math.min(0, Math.max(overX, overY))
  return Math.max(0, corner - outside)
}

// A quarter round that climbs from 0 to 1 over the first `size` of a depth.
export function roundedSide(depth: number, size: number): number {
  return Math.sqrt(Math.max(0, 1 - Math.max(0, 1 - depth / size) ** 2))
}

export function smoothStep(from: number, to: number, value: number): number {
  const share = Math.max(0, Math.min(1, (value - from) / (to - from)))
  return share * share * (3 - 2 * share)
}
