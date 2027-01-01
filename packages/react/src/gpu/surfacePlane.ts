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
// with y up; u runs left to right and v bottom to top over the box. A
// deform's `place` speaks content px, as surfaceDeformLaw.ts maps it.
//
// A plane rebuilt for a new size or `segments`, or prepared again after its
// GPU resources were cleared, starts in the shape the scene last gave it:
// the last `deform` placement and every extra attribute. An attribute set
// for another vertex count keeps its width and reads zero until the scene
// sets it again, so a draw never lacks the buffer its material reads.
//
// Ownership: this module owns the plane's layout, GPU buffers and shape, and
// loads with the engine, so a page pays for it only once WebGPU starts.
// Surface.tsx holds the prop by value, so a new array literal does not
// rebuild the plane; surfaceSlots.ts builds and reshapes it.

import { computeAabb, type Aabb } from './math'
import { FLAT_TOLERANCE_PX, deformPlanePositions, type SurfaceDeformPlace } from '../primitives/surface/surfaceDeformLaw'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_INDEX, GPU_BUFFER_USAGE_VERTEX } from './gpuConstants'
import { retireGpuResource } from './gpuRetire'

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
  const before = apronTicks(apron, inner[1] ?? side).map((d) => -d).reverse()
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

  let vi = 0
  for (const y of ys) {
    for (const x of xs) {
      positions[vi * 3] = x - width / 2
      positions[vi * 3 + 1] = height / 2 - y
      uvs[vi * 2] = x / safeW
      uvs[vi * 2 + 1] = 1 - y / safeH
      vi += 1
    }
  }

  let k = 0
  for (let iy = 0; iy + 1 < rows; iy++) {
    for (let ix = 0; ix + 1 < cols; ix++) {
      const a = iy * cols + ix
      const c = a + cols
      indices[k] = a
      indices[k + 1] = c
      indices[k + 2] = a + 1
      indices[k + 3] = a + 1
      indices[k + 4] = c
      indices[k + 5] = c + 1
      k += 6
    }
  }
  return { positions, uvs, indices, vertexCount }
}

/** The intervals between `ticks` that lie within 0..`side`. The ticks ascend, so they are one run. */
function cellsWithin(ticks: readonly number[], side: number) {
  const from = ticks.findIndex((tick) => tick >= 0)
  const past = ticks.findIndex((tick) => tick > side)
  return { from, to: (past < 0 ? ticks.length : past) - 1 }
}

/** The indices of the cells inside the box, in the order `indices` holds them. */
export function boxCells(indices: Uint32Array<ArrayBuffer>, width: number, height: number, xs: readonly number[], ys: readonly number[]): Uint32Array<ArrayBuffer> {
  const across = cellsWithin(xs, width)
  const down = cellsWithin(ys, height)
  const box = new Uint32Array((across.to - across.from) * (down.to - down.from) * 6)
  for (let row = down.from, at = 0; row < down.to; row++, at += (across.to - across.from) * 6) {
    const start = row * (xs.length - 1)
    box.set(indices.subarray((start + across.from) * 6, (start + across.to) * 6), at)
  }
  return box
}

// ── GPU plane ──────────────────────────────────────────────────────────

/** Part of an index buffer: `count` indices from `first`. */
export interface IndexRange {
  readonly first: number
  readonly count: number
}

/** The triangles of a plane, and which of them lie inside its box. */
export interface TriangleList {
  readonly indices: Uint32Array<ArrayBuffer>
  readonly box: IndexRange
}

export interface GpuGeometry {
  readonly positions: Float32Array<ArrayBuffer>
  readonly uvs: Float32Array<ArrayBuffer>
  /** Every cell's triangles, which a pointer hits. */
  readonly indices: Uint32Array<ArrayBuffer>
  readonly vertexCount: number
  readonly posBuffer: GPUBuffer
  readonly uvBuffer: GPUBuffer
  /**
   * The triangles a draw encodes: every cell's, or a list that covers the same surface (`drawTriangles`).
   * A new list frees the buffer before it, so read both at each draw.
   */
  indexBuffer: GPUBuffer
  indexCount: number
  /** Where `indexBuffer` holds the triangles inside the box, without the apron's. */
  boxIndices: IndexRange
  /** Each extra attribute's buffer, sized to the data last set, so its size is that data's length. */
  readonly extraBuffers: Map<number, GPUBuffer>
  bounds: Aabb
  /** True while the positions differ from the flat plane the geometry was built as. */
  deformed: boolean
  /** Counts the writes of `positions` to `posBuffer`, so a pass that keeps its output knows when they changed. */
  positionsVersion: number
  updatePositions(): void
  /** Draws `list` in place of every cell's triangles until the positions change, or every cell's again for null. */
  drawTriangles(list: TriangleList | null): void
  setExtraAttribute(slot: number, data: Float32Array<ArrayBuffer>): void
  dispose(): void
}

/** A vertex attribute past uv that a material reads: its `@location`, and the bytes it reads per vertex. */
export interface ExtraAttribute {
  readonly location: number
  readonly stride: number
  /** 'plane' when the plane fills it with its own directions (planeNormals.ts); otherwise a scene sets it. */
  readonly source?: 'plane'
}

/**
 * Whether the scene has set the extra attribute feeding each of `attributes`, as slot `location - 2`, with one
 * stride per vertex of the plane. An indexed draw does not validate a vertex buffer's length, so a shorter buffer draws
 * its last vertices from out-of-bounds reads, and a longer one reads each vertex's values from the wrong offset
 * (decisions.md #137).
 */
export function extraAttributesFit(
  geometry: Pick<GpuGeometry, 'extraBuffers' | 'vertexCount'>, attributes: readonly ExtraAttribute[] | undefined,
): boolean {
  if (!attributes) return true
  for (const { location, stride } of attributes) {
    if (geometry.extraBuffers.get(location - 2)?.size !== geometry.vertexCount * stride) return false
  }
  return true
}

/** Binds `attributes`, in order, at the material's vertex buffers 2, 3, …, each from the extra attribute a scene set as slot `location - 2`. */
export function bindExtraAttributes(
  pass: Pick<GPURenderPassEncoder, 'setVertexBuffer'>, geometry: Pick<GpuGeometry, 'extraBuffers'>, attributes: readonly ExtraAttribute[] | undefined,
): void {
  if (!attributes) return
  let buffer = 2
  for (const { location } of attributes) pass.setVertexBuffer(buffer++, geometry.extraBuffers.get(location - 2) ?? null)
}

/** The vertex buffers `createPlaneGeometry` fills: position at `@location(0)`, uv at `@location(1)`. */
export const PLANE_VERTEX_BUFFERS: readonly GPUVertexBufferLayout[] = [
  { arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
  { arrayStride: 8, attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x2' }] },
]

export function createPlaneGeometry(
  device: GPUDevice,
  width: number,
  height: number,
  columns: SurfaceSegmentAxis = 1,
  rows: SurfaceSegmentAxis = 1,
  apronX = 0,
  apronY = 0,
): GpuGeometry {
  const xs = planeTicks(segmentCuts(columns, 'columns'), width, apronX)
  const ys = planeTicks(segmentCuts(rows, 'rows'), height, apronY)
  const { positions, uvs, indices, vertexCount } = buildPlaneArrays(width, height, xs, ys)
  const buffer = (bytes: number, usage: number) => device.createBuffer({ size: Math.max(4, bytes), usage: usage | GPU_BUFFER_USAGE_COPY_DST })
  const filled = (data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: number, spareBytes = 0) => {
    const buf = buffer(data.byteLength + spareBytes, usage)
    device.queue.writeBuffer(buf, 0, data)
    return buf
  }
  const posBuffer = filled(positions, GPU_BUFFER_USAGE_VERTEX)
  const uvBuffer = filled(uvs, GPU_BUFFER_USAGE_VERTEX)
  const hasApron = apronX > 0 || apronY > 0
  const box = hasApron ? boxCells(indices, width, height, xs, ys) : null
  const everyCell = filled(indices, GPU_BUFFER_USAGE_INDEX, box?.byteLength)
  if (box) device.queue.writeBuffer(everyCell, indices.byteLength, box)
  const everyCellInBox = box ? { first: indices.length, count: box.length } : { first: 0, count: indices.length }
  let isDisposed = false

  const extraBuffers = new Map<number, GPUBuffer>()
  const flat = positions.slice()
  const geo: GpuGeometry = {
    positions,
    uvs,
    indices,
    vertexCount,
    posBuffer,
    uvBuffer,
    indexBuffer: everyCell,
    indexCount: indices.length,
    boxIndices: everyCellInBox,
    extraBuffers,
    bounds: computeAabb(positions),
    deformed: false,
    positionsVersion: 0,
    updatePositions() {
      device.queue.writeBuffer(posBuffer, 0, positions)
      geo.positionsVersion += 1
      geo.drawTriangles(null)
      geo.bounds = computeAabb(positions)
      geo.deformed = false
      for (let i = 0; i < positions.length && !geo.deformed; i++) {
        geo.deformed = Math.abs((positions[i] ?? 0) - (flat[i] ?? 0)) > FLAT_TOLERANCE_PX
      }
    },
    drawTriangles(list) {
      if (isDisposed) return
      const before = geo.indexBuffer
      geo.indexBuffer = list ? filled(list.indices, GPU_BUFFER_USAGE_INDEX) : everyCell
      geo.indexCount = (list?.indices ?? indices).length
      geo.boxIndices = list?.box ?? everyCellInBox
      if (before !== everyCell) retireGpuResource(device, before)
    },
    setExtraAttribute(slot, data) {
      let buf = extraBuffers.get(slot)
      if (!buf || buf.size !== data.byteLength) {
        retireGpuResource(device, buf)
        buf = buffer(data.byteLength, GPU_BUFFER_USAGE_VERTEX)
        extraBuffers.set(slot, buf)
      }
      device.queue.writeBuffer(buf, 0, data.buffer, data.byteOffset, data.byteLength)
    },
    dispose() {
      geo.drawTriangles(null)
      isDisposed = true
      // Work on a shorter list for these positions stops.
      geo.positionsVersion += 1
      retireGpuResource(device, posBuffer)
      retireGpuResource(device, uvBuffer)
      retireGpuResource(device, everyCell)
      for (const buf of extraBuffers.values()) retireGpuResource(device, buf)
      extraBuffers.clear()
    },
  }
  return geo
}

export function deformGpuGeometry(
  geo: GpuGeometry, size: readonly [number, number], place: SurfaceDeformPlace, beforeWrite?: () => void,
): void {
  if (deformPlanePositions(geo.positions, geo.uvs, geo.vertexCount, size, place, beforeWrite).moved) geo.updatePositions()
}

/** What a scene last placed on a Surface's plane, kept so a new plane starts in that shape. */
export interface PlaneShape {
  place: SurfaceDeformPlace | null
  readonly extra: Map<number, { readonly data: Float32Array<ArrayBuffer>; readonly vertexCount: number }>
}

export function reshapePlane(geo: GpuGeometry, size: readonly [number, number], shape: PlaneShape): void {
  if (shape.place) deformGpuGeometry(geo, size, shape.place)
  for (const [slot, { data, vertexCount }] of shape.extra) {
    const valuesPerVertex = data.length / vertexCount
    // A length that is no whole number of values per vertex carries over as it is, and still refuses the draw.
    const resized = vertexCount !== geo.vertexCount && Number.isInteger(valuesPerVertex)
    geo.setExtraAttribute(slot, resized ? new Float32Array(geo.vertexCount * valuesPerVertex) : data)
  }
}
