import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asGpu } from './gpuTestDoubles'
import { joinCells, screenScale, updateJoinedCells, type CellGrid } from './joinedCells'
import { planeColumns } from '../primitives/surface/surfaceNormalLaw'
import { joinCellsAtRest } from './cellsAtRest'
import { mat4FromPositionEulerScale, mat4Multiply, mat4PerspectiveZeroToOne } from './math'
import { fillPlaneNormals } from './planeNormals'
import { createPlaneGeometry, type ExtraAttribute, type GpuGeometry, type SurfaceSegmentAxis } from './surfacePlane'

const SIDE = 240
const TOLERANCE = 1 / 16
const SLOT = 13

const device = asGpu<GPUDevice>({
  createBuffer: ({ size }: GPUBufferDescriptor) => asGpu<GPUBuffer>({ size, destroy() {} }),
  queue: asGpu<GPUQueue>({ writeBuffer() {} }),
})

beforeEach(() => { vi.stubGlobal('document', { timeline: { currentTime: 0 } }) })
afterEach(() => { vi.unstubAllGlobals() })

type Height = (x: number, y: number) => number
const dome: Height = (x, y) => 60 * Math.exp(-((x - 120) ** 2 + (y - 120) ** 2) / 2400)
const fold: Height = (x) => Math.max(0, x - 120) * 0.8
const wave: Height = (x, y) => 4 * Math.sin(x / 17) * Math.cos(y / 23)

function bend(geometry: GpuGeometry, height: Height) {
  for (let i = 0; i < geometry.vertexCount; i++) {
    const x = (geometry.uvs[i * 2] ?? 0) * SIDE
    const y = (1 - (geometry.uvs[i * 2 + 1] ?? 0)) * SIDE
    geometry.positions[i * 3 + 2] = height(x, y)
  }
  geometry.updatePositions()
  fillPlaneNormals(geometry, SLOT, false)
}

const uneven = (count: number) => Array.from({ length: count }, (_, i) => ((i + 1) / (count + 1)) ** 1.4)

function bentPlane(height: Height, columns: SurfaceSegmentAxis = 100, rows: SurfaceSegmentAxis = 90, margin = 0) {
  const geometry = createPlaneGeometry(device, SIDE, SIDE, columns, rows, margin, margin)
  bend(geometry, height)
  const filled = geometry.positions.length / 3 * 4
  const directions = new Float32Array(filled)
  const setExtraAttribute = geometry.setExtraAttribute.bind(geometry)
  geometry.setExtraAttribute = (slot, data) => { directions.set(data); setExtraAttribute(slot, data) }
  bend(geometry, height)
  const gridColumns = planeColumns(geometry.uvs)
  const grid: CellGrid = { columns: gridColumns, rows: geometry.vertexCount / gridColumns, positions: geometry.positions, uvs: geometry.uvs, directions }
  return { geometry, grid }
}

function joinedList(grid: CellGrid) {
  const steps = joinCells(grid, TOLERANCE, 1)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

const joined = (grid: CellGrid) => [...joinedList(grid).indices]

function openEdges(triangles: readonly number[], { columns, rows }: CellGrid): number {
  const edges = new Map<string, number>()
  for (let t = 0; t < triangles.length; t += 3) {
    const [a = 0, b = 0, c = 0] = triangles.slice(t, t + 3)
    for (const [from, to] of [[a, b], [b, c], [c, a]] as const) edges.set(`${from}>${to}`, (edges.get(`${from}>${to}`) ?? 0) + 1)
  }
  let open = 0
  for (const [edge, uses] of edges) {
    const [from = 0, to = 0] = edge.split('>').map(Number)
    if (uses > 1) open += 1
    if (edges.has(`${to}>${from}`)) continue
    const onOneSide = [0, columns - 1].some((side) => from % columns === side && to % columns === side)
      || [0, rows - 1].some((side) => Math.floor(from / columns) === side && Math.floor(to / columns) === side)
    if (!onOneSide) open += 1
  }
  return open
}

function strays(triangles: readonly number[], { columns, positions, directions, uvs }: CellGrid) {
  let moved = 0
  let turned = 0
  let seen = 0
  const at = (i: number) => [i % columns, Math.floor(i / columns)] as const
  for (let t = 0; t < triangles.length; t += 3) {
    const corners = triangles.slice(t, t + 3)
    const [a = 0, b = 0, c = 0] = corners
    const uv = (i: number) => [uvs[i * 2] ?? 0, uvs[i * 2 + 1] ?? 0] as const
    const [ax, ay] = uv(a)
    const [bx, by] = uv(b)
    const [cx, cy] = uv(c)
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    expect(area).toBeGreaterThan(0)
    const columnsOf = corners.map((i) => at(i)[0])
    const rowsOf = corners.map((i) => at(i)[1])
    for (let row = Math.min(...rowsOf); row <= Math.max(...rowsOf); row++) {
      for (let column = Math.min(...columnsOf); column <= Math.max(...columnsOf); column++) {
        const i = row * columns + column
        const [x, y] = uv(i)
        const wb = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / area
        const wc = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / area
        const wa = 1 - wb - wc
        if (Math.min(wa, wb, wc) < -1e-6) continue
        seen += 1
        const blend = (values: ArrayLike<number>, stride: number) =>
          [0, 1, 2].map((k) => wa * (values[a * stride + k] ?? 0) + wb * (values[b * stride + k] ?? 0) + wc * (values[c * stride + k] ?? 0))
        moved = Math.max(moved, Math.hypot(...blend(positions, 3).map((value, k) => value - (positions[i * 3 + k] ?? 0))))
        if (!directions) continue
        const facing = blend(directions, 4)
        const dot = facing.reduce((sum, value, k) => sum + value * (directions[i * 4 + k] ?? 0), 0) / Math.hypot(...facing)
        turned = Math.max(turned, (Math.acos(Math.min(1, dot)) * 180) / Math.PI)
      }
    }
  }
  return { moved, turned, seen }
}

describe('joinCells', () => {
  it.each([
    ['a dome', dome, 100, 90], ['a fold', fold, 100, 90], ['a wave', wave, 100, 90], ['a dome with uneven cuts', dome, uneven(110), uneven(70)],
  ] as const)('covers %s once with fewer triangles, no crack and no vertex far from them', (_, height, columns, rows) => {
    const { grid, geometry } = bentPlane(height, columns, rows)
    const triangles = joined(grid)
    expect(triangles.length).toBeLessThan(geometry.indices.length * 0.75)
    expect(openEdges(triangles, grid)).toBe(0)
    const { moved, turned, seen } = strays(triangles, grid)
    expect(seen).toBeGreaterThanOrEqual(geometry.vertexCount)
    expect(moved).toBeLessThanOrEqual(TOLERANCE)
    expect(turned).toBeLessThanOrEqual(0.5)
  })

  it('leaves an edge open to the crack check when a cell skips a vertex its neighbour keeps', () => {
    const grid = { columns: 3, rows: 3 } as const
    const plane = createPlaneGeometry(device, SIDE, SIDE, 2, 2)
    const whole = [0, 6, 2, 2, 6, 8]
    const besideSmaller = [0, 6, 1, 1, 6, 7, 1, 4, 2, 2, 4, 5, 4, 7, 5, 5, 7, 8]
    const full = { ...grid, positions: plane.positions, uvs: plane.uvs, directions: null }
    expect(openEdges(whole, full)).toBe(0)
    expect(openEdges(besideSmaller, full)).toBeGreaterThan(0)
  })

  it('joins no cell across the edge of the box, and lists the cells inside it last', () => {
    const { grid } = bentPlane(dome, 100, 90, 12)
    const { indices, box } = joinedList(grid)
    expect(openEdges([...indices], grid)).toBe(0)
    expect(box.first + box.count).toBe(indices.length)
    let area = 0
    for (let t = box.first; t < indices.length; t += 3) {
      const corners = [...indices.slice(t, t + 3)].map((i) => [grid.uvs[i * 2] ?? NaN, grid.uvs[i * 2 + 1] ?? NaN] as const)
      const [a, b, c] = corners
      if (!a || !b || !c) throw new Error('A triangle lacks a corner')
      for (const at of corners.flat()) expect(at >= 0 && at <= 1).toBe(true)
      area += ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2
    }
    expect(area).toBeCloseTo(1, 4)
  })

  it('joins no cell on a crease', () => {
    const { grid } = bentPlane(fold)
    const triangles = joined(grid)
    const creased = (i: number) => (grid.directions?.[i * 4 + 3] ?? 1) < 0.99
    let onCrease = 0
    for (let t = 0; t < triangles.length; t += 3) {
      const corners = triangles.slice(t, t + 3)
      if (!corners.some(creased)) continue
      onCrease += 1
      const across = corners.map((i) => i % grid.columns)
      const down = corners.map((i) => Math.floor(i / grid.columns))
      expect(Math.max(...across) - Math.min(...across)).toBe(1)
      expect(Math.max(...down) - Math.min(...down)).toBe(1)
    }
    expect(onCrease).toBeGreaterThan(0)
  })

  it('keeps cells whose rows turn within a surface that stays flat', () => {
    const { grid } = bentPlane(() => 0, 200, 3)
    const skewed = Float32Array.from(grid.positions)
    for (let i = 0; i < skewed.length / 3; i++) skewed[i * 3 + 1] = (skewed[i * 3 + 1] ?? 0) + ((i % grid.columns) % 2 ? 0.015 : -0.015)
    const directions = new Float32Array((skewed.length / 3) * 4).map((_, k) => (k % 4 > 1 ? 1 : 0))
    expect(joined({ ...grid, directions }).length).toBeLessThan(200)
    expect(joined({ ...grid, positions: skewed, directions }).length).toBe(200 * 6)
  })

  it('draws a cell that joins nothing with the plane\'s own two triangles', () => {
    const rough: Height = (x, y) => 30 * Math.sin(x * 1.7) * Math.cos(y * 2.3)
    const { grid, geometry } = bentPlane(rough, 6, 5)
    const cornersOf = (list: readonly number[]) => Array.from({ length: list.length / 3 }, (_, t) => list.slice(t * 3, t * 3 + 3).sort((a, b) => a - b).join()).sort()
    expect(cornersOf(joined(grid))).toEqual(cornersOf([...geometry.indices]))
  })
})

let idleMs = 50
const shown = (scale: number, stretch = 1) => ({ scale, stretch })

describe('updateJoinedCells', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestIdleCallback', (run: (idle: { timeRemaining(): number }) => void) => setTimeout(() => { run({ timeRemaining: () => idleMs }) }, 0))
    idleMs = 50
  })
  afterEach(() => { vi.useRealTimers() })

  function atRest(height: Height = dome, columns = 100, rows = 90) {
    const { geometry } = bentPlane(height, columns, rows)
    const draw = (nowMs: number, { scale = 2, stretch = 1, mayJoin = true } = {}) => {
      updateJoinedCells(geometry, mayJoin, shown(scale, stretch), nowMs)
      vi.runAllTimers()
      return geometry.indexCount < geometry.indices.length
    }
    return { geometry, draw }
  }

  it('joins cells once the mesh has rested, and draws them all in the frame it moves', () => {
    const { geometry, draw } = atRest()
    expect([draw(0), draw(100), draw(300)]).toEqual([false, false, true])
    bend(geometry, wave)
    expect(geometry.indexCount).toBe(geometry.indices.length)
    expect([draw(316), draw(500), draw(600)]).toEqual([false, false, true])
  })

  it('leaves a mesh that moved during the work with every cell', () => {
    const { geometry } = atRest()
    updateJoinedCells(geometry, true, shown(2), 0)
    updateJoinedCells(geometry, true, shown(2), 300)
    bend(geometry, wave)
    vi.runAllTimers()
    expect(geometry.indexCount).toBe(geometry.indices.length)
  })

  it('starts again for a mesh shown larger, and keeps the list for a small lift', () => {
    const { geometry, draw } = atRest()
    draw(0)
    draw(300)
    const small = geometry.indexCount
    draw(316, { scale: 2.2 })
    expect(geometry.indexCount).toBe(small)
    updateJoinedCells(geometry, true, shown(4), 332)
    expect(geometry.indexCount).toBe(geometry.indices.length)
    vi.runAllTimers()
    expect(geometry.indexCount).toBeGreaterThan(small)
    expect(geometry.indexCount).toBeLessThan(geometry.indices.length)
  })

  it('draws every cell for a material that may not join, and for cells that are wide on screen', () => {
    const { draw } = atRest()
    expect([draw(0, { mayJoin: false }), draw(300, { mayJoin: false })]).toEqual([false, false])
    expect(draw(600)).toBe(true)
    expect(draw(616, { mayJoin: false })).toBe(false)
    const wide = atRest()
    expect([wide.draw(0, { scale: 8 }), wide.draw(300, { scale: 8 })]).toEqual([false, false])
  })

  it('starts again when the mesh is stretched further or shown much smaller', () => {
    const { geometry, draw } = atRest()
    draw(0)
    draw(300)
    const even = geometry.indexCount
    updateJoinedCells(geometry, true, shown(2, 3), 316)
    expect(geometry.indexCount).toBe(geometry.indices.length)
    vi.runAllTimers()
    expect(geometry.indexCount).toBeGreaterThan(even)
    draw(332, { scale: 0.5 })
    expect(geometry.indexCount).toBeLessThan(even)
  })

  it('keeps every cell of a mesh that would save less than a quarter', () => {
    const { geometry, draw } = atRest((x, y) => (x < 200 ? Math.sin(x * 2) * Math.sin(y * 2) : 0))
    draw(0)
    draw(300)
    expect(geometry.indexCount).toBe(geometry.indices.length)
  })

  it('joins cells that are narrow along one side only', () => {
    const { draw } = atRest((_, y) => 20 * Math.sin(y / 60), 1, 200)
    draw(0)
    expect(draw(300)).toBe(true)
  })

  it('goes on with the other meshes after one fails', () => {
    const broken = bentPlane(dome).geometry
    const sound = bentPlane(dome).geometry
    broken.drawTriangles = (triangles) => { if (triangles) throw new Error('out of memory') }
    for (const geometry of [broken, sound]) for (const at of [0, 300]) updateJoinedCells(geometry, true, shown(2), at)
    expect(() => vi.runAllTimers()).toThrow('out of memory')
    vi.runAllTimers()
    expect(sound.indexCount).toBeLessThan(sound.indices.length)
  })

  it('works on two meshes in one queue, and stops work on a disposed mesh', () => {
    idleMs = 0
    const first = bentPlane(dome).geometry
    const second = bentPlane(wave).geometry
    for (const geometry of [first, second]) for (const at of [0, 300]) updateJoinedCells(geometry, true, shown(2), at)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersToNextTimer()
    expect(vi.getTimerCount()).toBe(1)
    first.dispose()
    second.dispose()
    vi.advanceTimersToNextTimer()
    vi.advanceTimersToNextTimer()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('screenScale', () => {
  it.each([[0, 0, 1], [0.8, 0.8, 1], [0.3, -1.1, 2.5]])('finds the largest step on screen at any corner (tilt %f, turn %f, depth scale %f)', (rx, ry, sz) => {
    const width = 1440
    const height = 900
    const cameraZ = height / 2 / Math.tan((21 * Math.PI) / 180)
    const view = mat4FromPositionEulerScale(0, 0, -cameraZ, 0, 0, 0, 1, 1, 1)
    const mvp = mat4Multiply(mat4Multiply(mat4PerspectiveZeroToOne((42 * Math.PI) / 180, width / height, 1, 5000), view), mat4FromPositionEulerScale(80, -40, 30, rx, ry, 0, 1, 1, sz))
    const at = (x: number, y: number, z: number) => {
      const clip = (row: number) => (mvp[row] ?? 0) * x + (mvp[row + 4] ?? 0) * y + (mvp[row + 8] ?? 0) * z + (mvp[row + 12] ?? 0)
      return [((clip(0) / clip(3)) * width) / 2, ((clip(1) / clip(3)) * height) / 2] as const
    }
    let largest = 0
    for (const x of [-150, 150]) for (const y of [-100, 100]) for (const z of [0, 40]) {
      const [left, top] = at(x, y, z)
      for (let a = 0; a < 90; a++) for (let b = 0; b < 180; b++) {
        const [polar, turn] = [(a * Math.PI) / 90, (b * Math.PI) / 90]
        const step = 0.05
        const [right, bottom] = at(x + step * Math.sin(polar) * Math.cos(turn), y + step * Math.sin(polar) * Math.sin(turn), z + step * Math.cos(polar))
        largest = Math.max(largest, Math.hypot(right - left, bottom - top) / step)
      }
    }
    const scale = screenScale({ minX: -150, minY: -100, minZ: 0, maxX: 150, maxY: 100, maxZ: 40 }, mvp, { width, height, dpr: 2 })
    expect(scale / 2 / largest).toBeCloseTo(1, 2)
  })
})

describe('joinCellsAtRest', () => {
  const plane: ExtraAttribute = { location: SLOT + 2, stride: 16, source: 'plane' }
  const viewport = asGpu<Parameters<typeof joinCellsAtRest>[4]>({ width: 1440, height: 900, dpr: 2 })
  const flatView = new Float32Array([1 / 720, 0, 0, 0, 0, 1 / 450, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])

  it.each([
    ['the plane\'s own directions', { extraAttributes: [plane] }, true],
    ['an attribute a scene set', { extraAttributes: [plane, { location: 3, stride: 4 }] }, false],
    ['vertices it moves itself', { extraAttributes: [plane], deformsVertices: true }, false],
  ])('joins cells or not for a material that reads %s', async (_, reads, joins) => {
    const { geometry } = bentPlane(dome)
    const other = bentPlane(dome).geometry
    const material = asGpu<Parameters<typeof joinCellsAtRest>[1]>(reads)
    const plain = asGpu<Parameters<typeof joinCellsAtRest>[1]>({ extraAttributes: [plane] })
    const draw = (nowMs: number) => {
      joinCellsAtRest(geometry, material, { x: 0, y: 0, z: 0 }, flatView, viewport, nowMs)
      joinCellsAtRest(other, plain, { x: 0, y: 0, z: 0 }, flatView, viewport, nowMs)
    }
    draw(0)
    await import('./joinedCells')
    await vi.dynamicImportSettled()
    draw(100)
    draw(400)
    await vi.waitFor(() => { expect(other.indexCount).toBeLessThan(other.indices.length) })
    expect(geometry.indexCount < geometry.indices.length).toBe(joins)
  })
})
