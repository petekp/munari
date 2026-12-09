// Surface plane — the vertices of a Surface's mesh, laid out from its `segments`.
//
// The law: a deform places only vertices, and the GPU draws each triangle
// between its corners in a straight line, so a bend needs short cells where
// it is tight and can use long ones elsewhere. An axis is a count of equal
// cells or the cuts between cells, as fractions of the box side measured
// from its left or top edge (content px, the opposite direction to uv.y).
// A count n is the cut list k/n, so both spellings build one mesh. The
// apron outside the box, which carries a bleed or a capture pad, is cut
// into equal cells no wider than the box cell beside it, so a bent pad
// bends with the card (decisions.md #97). Positions are centred on the box
// with y up; u runs left to right and v bottom to top over the box.
//
// Ownership: this module validates and lays out the cuts inside the lazily
// loaded engine, so a page pays for it only once WebGPU starts; Surface.tsx
// holds the prop by value, so a new array literal does not rebuild the
// plane; gpuGeometry.ts uploads these arrays.

/** One axis of a Surface's mesh: a count of equal cells, or the cuts between cells. */
export type SurfaceSegmentAxis = number | readonly number[]

function isCutList(axis: SurfaceSegmentAxis): axis is readonly number[] {
  return Array.isArray(axis)
}

/** An axis's cuts: strictly increasing fractions in (0, 1). Throws on anything else. */
export function segmentCuts(axis: SurfaceSegmentAxis, name: string): readonly number[] {
  const cuts = isCutList(axis) ? axis : Number.isInteger(axis) && axis > 0 ? Array.from({ length: axis - 1 }, (_, i) => (i + 1) / axis) : [Number.NaN]
  if (!cuts.every((cut, i) => cut > (cuts[i - 1] ?? 0) && cut < 1)) {
    throw new Error(`Surface segments: ${name} must be a whole count or cuts rising between 0 and 1, got ${String(axis)}`)
  }
  return cuts
}

function apronTicks(apron: number, cell: number): number[] {
  const count = cell > 0 ? Math.ceil(apron / cell) : 1
  return Array.from({ length: count }, (_, i) => (apron * (i + 1)) / count)
}

/** Vertex offsets along one axis, in px from the box's left or top edge, apron included. */
export function planeTicks(cuts: readonly number[], side: number, apron: number): number[] {
  const inner = [0, ...cuts.map((cut) => cut * side), side]
  if (!(apron > 0)) return inner
  const before = apronTicks(apron, (inner[1] ?? side) - 0).map((d) => -d).reverse()
  const after = apronTicks(apron, side - (inner[inner.length - 2] ?? 0)).map((d) => side + d)
  return [...before, ...inner, ...after]
}

/** Positions, uvs and indices of a `width` × `height` plane with vertices at `xs` × `ys` (planeTicks). */
export function buildPlaneArrays(width: number, height: number, xs: readonly number[], ys: readonly number[]) {
  const cols = xs.length
  const rows = ys.length
  const vertexCount = cols * rows
  const positions = new Float32Array(vertexCount * 3)
  const uvs = new Float32Array(vertexCount * 2)
  const indices = new Uint32Array((cols - 1) * (rows - 1) * 6)
  const safeW = Math.max(1, width)
  const safeH = Math.max(1, height)

  ys.forEach((y, iy) => {
    xs.forEach((x, ix) => {
      const vi = iy * cols + ix
      positions[vi * 3] = x - width / 2
      positions[vi * 3 + 1] = height / 2 - y
      uvs[vi * 2] = x / safeW
      uvs[vi * 2 + 1] = 1 - y / safeH
    })
  })

  let k = 0
  for (let iy = 0; iy + 1 < rows; iy++) {
    for (let ix = 0; ix + 1 < cols; ix++) {
      const a = iy * cols + ix
      const c = a + cols
      indices.set([a, c, a + 1, a + 1, c, c + 1], k)
      k += 6
    }
  }
  return { positions, uvs, indices, vertexCount }
}
