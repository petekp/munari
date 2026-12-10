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
import { GPU_BUFFER_USAGE } from './gpuGeometry'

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

// ── GPU plane ──────────────────────────────────────────────────────────

export interface GpuGeometry {
  readonly positions: Float32Array<ArrayBuffer>
  readonly uvs: Float32Array<ArrayBuffer>
  readonly indices: Uint32Array<ArrayBuffer>
  readonly indexCount: number
  readonly vertexCount: number
  readonly posBuffer: GPUBuffer
  readonly uvBuffer: GPUBuffer
  readonly indexBuffer: GPUBuffer
  readonly extraBuffers: Map<number, GPUBuffer>
  bounds: Aabb
  /** True while the positions differ from the flat plane the geometry was built as. */
  deformed: boolean
  updatePositions(): void
  setExtraAttribute(slot: number, data: Float32Array<ArrayBuffer>): void
  dispose(): void
}

// A thousandth of a CSS pixel: far below a visible offset or a pointer hit
// error, and above the float32 rounding between a built plane and a deform()
// that places every vertex back at rest (under 3e-4 px on a 4000 px Surface).
const FLAT_TOLERANCE_PX = 1e-3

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
  const posBuffer = device.createBuffer({
    size: Math.max(4, positions.byteLength),
    usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
  })
  device.queue.writeBuffer(posBuffer, 0, positions)

  const uvBuffer = device.createBuffer({
    size: Math.max(4, uvs.byteLength),
    usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
  })
  device.queue.writeBuffer(uvBuffer, 0, uvs)

  const indexBuffer = device.createBuffer({
    size: Math.max(4, indices.byteLength),
    usage: GPU_BUFFER_USAGE.INDEX | GPU_BUFFER_USAGE.COPY_DST,
  })
  device.queue.writeBuffer(indexBuffer, 0, indices)

  const extraBuffers = new Map<number, GPUBuffer>()
  const flat = positions.slice()
  const geo: GpuGeometry = {
    positions,
    uvs,
    indices,
    indexCount: indices.length,
    vertexCount,
    posBuffer,
    uvBuffer,
    indexBuffer,
    extraBuffers,
    bounds: computeAabb(positions),
    deformed: false,
    updatePositions() {
      device.queue.writeBuffer(posBuffer, 0, positions)
      geo.bounds = computeAabb(positions)
      geo.deformed = positions.some((p, i) => Math.abs(p - (flat[i] ?? 0)) > FLAT_TOLERANCE_PX)
    },
    setExtraAttribute(slot, data) {
      let buf = extraBuffers.get(slot)
      if (!buf || buf.size < data.byteLength) {
        buf?.destroy()
        buf = device.createBuffer({
          size: Math.max(4, data.byteLength),
          usage: GPU_BUFFER_USAGE.VERTEX | GPU_BUFFER_USAGE.COPY_DST,
        })
        extraBuffers.set(slot, buf)
      }
      device.queue.writeBuffer(buf, 0, data.buffer, data.byteOffset, data.byteLength)
    },
    dispose() {
      posBuffer.destroy()
      uvBuffer.destroy()
      indexBuffer.destroy()
      for (const buf of extraBuffers.values()) buf.destroy()
      extraBuffers.clear()
    },
  }
  return geo
}

export interface DeformedPoint {
  readonly x: number
  readonly y: number
  readonly z?: number
}

export function deformGpuGeometry(
  geo: GpuGeometry,
  size: readonly [number, number],
  place: (x: number, y: number, index: number) => DeformedPoint,
): void {
  const [w, h] = size
  const positions = geo.positions
  let moved = false
  for (let i = 0; i < geo.vertexCount; i++) {
    const u = geo.uvs[i * 2] ?? 0
    const v = geo.uvs[i * 2 + 1] ?? 0
    const next = place((u - 0.5) * w, (v - 0.5) * h, i)
    const x = Math.fround(next.x)
    const y = Math.fround(next.y)
    const z = Math.fround(next.z ?? 0)
    if (positions[i * 3] !== x || positions[i * 3 + 1] !== y || positions[i * 3 + 2] !== z) {
      moved = true
      positions[i * 3] = x
      positions[i * 3 + 1] = y
      positions[i * 3 + 2] = z
    }
  }
  if (moved) geo.updatePositions()
}

/** What a scene last placed on a Surface's plane, kept so a new plane starts in that shape. */
export interface PlaneShape {
  place: ((x: number, y: number, index: number) => DeformedPoint) | null
  readonly extra: Map<number, { readonly data: Float32Array<ArrayBuffer>; readonly vertexCount: number }>
}

export function reshapePlane(geo: GpuGeometry, size: readonly [number, number], shape: PlaneShape): void {
  if (shape.place) deformGpuGeometry(geo, size, shape.place)
  for (const [slot, { data, vertexCount }] of shape.extra) {
    const fits = vertexCount === geo.vertexCount
    geo.setExtraAttribute(slot, fits ? data : new Float32Array(geo.vertexCount * (data.length / vertexCount)))
  }
}
