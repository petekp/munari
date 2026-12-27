// Joined cells — a shorter triangle list for a bent mesh at rest, which joins
// neighbouring cells wherever the surface between them is as good as straight.
//
// The law: the GPU runs a finish's shader for every triangle that touches a
// pixel, in blocks of 2 × 2 px, so cells a few pixels wide shade each pixel
// several times. A scene cannot lay its cuts to avoid it: a cut runs across the
// whole plane, so a round rim that needs short cells gives them to the flat
// middle too. A joined cell keeps the plane's own vertices and directions. It
// only leaves out those that lie within the tolerances below of the triangle
// drawn over them. Where cells of different sizes meet, both use every vertex
// left on the edge they share, so no crack opens.
//
// The fault: many of the materials page's bent finishes have cells about 2
// device px wide. With four samples per pixel its passes took 16.7 ms against
// 9.3 with one, and the canvas drew 53 times a second (M2 Pro, 2026-12-27).
//
// A mesh joins its cells in slices of idle time once its bend has rested. While
// the bend changes it draws every cell: the plane drops the shorter list
// whenever its positions change (surfacePlane.ts).
//
// Ownership: this module owns which cells join and when. cellsAtRest.ts loads
// it with the first bent mesh that wears a finish, and surfacePlane.ts owns the
// buffer the list goes to.

import { planeColumns } from '../primitives/surface/surfaceNormalLaw'
import type { ViewportState } from './host'
import type { Aabb, Mat4 } from './math'
import { planeNormalsOf } from './planeNormals'
import type { GpuGeometry, TriangleList } from './surfacePlane'

// How far a left-out vertex may lie from the triangle drawn over it, in device
// px. WebGPU's four samples stand a quarter of a pixel apart across a pixel.
const STRAY_PX = 1 / 4

// How far a left-out direction may turn from the one blended over it. A
// reflection turns by twice as much.
const TURN_DEGREES = 0.5

// How far the direction of the plane's own rows may turn within its surface. A
// brushed finish stretches its highlight along them. This holds for a cell's own
// two triangles. Vertices its neighbours keep can make thinner ones that turn
// further: up to 4.1° on the materials page's shapes, over less than 0.1 % of
// any shape's area.
const TANGENT_DEGREES = 2

// A vertex less smooth than this lies on a crease. A crease is lit partly by its
// triangles' own directions, which another triangle would change.
const SMOOTH = 0.99

// A list is made to keep the tolerances until its mesh is shown this much
// larger, so a card that lifts a little toward the camera keeps it.
const GROWTH = 1.25

// Blocks of cells that join on their own, so one step of the work stays short.
const BLOCK = 32

/** A grid of vertices, stored row by row from the top left. */
export interface CellGrid {
  readonly columns: number
  readonly rows: number
  readonly positions: ArrayLike<number>
  readonly uvs: ArrayLike<number>
  /** Per vertex: the unit normal, then its smoothness. Null on a flat plane. */
  readonly directions: ArrayLike<number> | null
}

// A cell is checked against its two triangles before its neighbours are known.
// A vertex a neighbour keeps on their shared edge bends those triangles by as
// much again, so the check allows half of each tolerance.
const CHECKED = 1 / 2

/** What a left-out vertex may differ by: its place in the grid's own px, and 1 minus the cosine of each turn. */
interface Limits {
  readonly moved: number
  readonly turned: number
  readonly rowsTurned: number
}

/**
 * How far vertex `i` lies from the point that blends vertices `a`, `b` and
 * `c` by `wa`, `wb` and the rest, as a share of the limits: at most 1 fits.
 */
function strayFrom(grid: CellGrid, i: number, a: number, b: number, c: number, wa: number, wb: number, limits: Limits): number {
  const { positions, directions } = grid
  const wc = 1 - wa - wb
  const blend = (values: ArrayLike<number>, stride: number, k: number) =>
    (values[a * stride + k] ?? 0) * wa + (values[b * stride + k] ?? 0) * wb + (values[c * stride + k] ?? 0) * wc
  const x = blend(positions, 3, 0) - (positions[i * 3] ?? 0)
  const y = blend(positions, 3, 1) - (positions[i * 3 + 1] ?? 0)
  const z = blend(positions, 3, 2) - (positions[i * 3 + 2] ?? 0)
  const moved = Math.sqrt(x * x + y * y + z * z) / limits.moved
  // A position that is no finite number fits no triangle.
  if (!(moved <= 1)) return Infinity
  if (!directions) return moved
  const nx = blend(directions, 4, 0)
  const ny = blend(directions, 4, 1)
  const nz = blend(directions, 4, 2)
  const facing = (nx * (directions[i * 4] ?? 0) + ny * (directions[i * 4 + 1] ?? 0) + nz * (directions[i * 4 + 2] ?? 0)) / Math.sqrt(nx * nx + ny * ny + nz * nz)
  return Math.max(moved, Math.sqrt(Math.max(0, 1 - facing) / limits.turned))
}

/** Whether the line from `a` to `b` runs the way of the one from `i` to `j`, both seen along the direction of vertex `at`. */
function rowsAgree({ positions, directions }: CellGrid, at: number, i: number, j: number, a: number, b: number, limits: Limits): boolean {
  if (!directions) return true
  const own = (k: number) => (positions[j * 3 + k] ?? 0) - (positions[i * 3 + k] ?? 0)
  const drawn = (k: number) => (positions[b * 3 + k] ?? 0) - (positions[a * 3 + k] ?? 0)
  const facing = (k: number) => directions[at * 4 + k] ?? 0
  const dot = (p: (k: number) => number, q: (k: number) => number) => p(0) * q(0) + p(1) * q(1) + p(2) * q(2)
  // Within the surface, two lines multiply as they do in space, less what each has along the direction.
  const ownOut = dot(own, facing)
  const drawnOut = dot(drawn, facing)
  const lengths = Math.sqrt(Math.max(0, dot(own, own) - ownOut * ownOut) * Math.max(0, dot(drawn, drawn) - drawnOut * drawnOut))
  return dot(own, drawn) - ownOut * drawnOut >= (1 - limits.rowsTurned) * lengths
}

interface Cell {
  readonly column: number
  readonly row: number
  readonly width: number
  readonly height: number
}

/** Whether the cells of `cell` draw as two triangles between its corners. */
function drawsAsOne(grid: CellGrid, { column, row, width, height }: Cell, limits: Limits): boolean {
  const { columns, uvs, directions } = grid
  const topLeft = row * columns + column
  const topRight = topLeft + width
  const bottomLeft = topLeft + height * columns
  const bottomRight = bottomLeft + width
  const u = (i: number) => uvs[i * 2] ?? 0
  const v = (i: number) => uvs[i * 2 + 1] ?? 0
  const across = u(topRight) - u(topLeft)
  const down = v(bottomLeft) - v(topLeft)
  for (let r = 0; r <= height; r++) {
    for (let c = 0; c <= width; c++) {
      const i = topLeft + r * columns + c
      if (directions && (directions[i * 4 + 3] ?? 0) < SMOOTH) return false
      const s = (u(i) - u(topLeft)) / across
      const t = (v(i) - v(topLeft)) / down
      const isUpper = s + t <= 1
      const stray = isUpper
        ? strayFrom(grid, i, topLeft, topRight, bottomLeft, 1 - s - t, s, limits)
        : strayFrom(grid, i, bottomRight, bottomLeft, topRight, s + t - 1, 1 - s, limits)
      if (stray > 1) return false
      const next = c < width ? i : i - 1
      const rowsFit = isUpper ? rowsAgree(grid, i, next, next + 1, topLeft, topRight, limits) : rowsAgree(grid, i, next, next + 1, bottomLeft, bottomRight, limits)
      if (!rowsFit) return false
    }
  }
  return true
}

/** How far the line of vertices from `first`, `steps` apart by `step`, strays from the straight line between its ends. */
function lineStray(grid: CellGrid, first: number, step: number, steps: number, limits: Limits): number {
  const last = first + step * steps
  let most = 0
  for (let k = 1; k < steps; k++) {
    const along = k / steps
    most = Math.max(most, strayFrom(grid, first + k * step, first, last, last, 1 - along, along, limits))
  }
  return most
}

/** The axis along which `cell` bends more, to split it across. */
function splitAxis(grid: CellGrid, { column, row, width, height }: Cell, limits: Limits): 'x' | 'y' {
  if (width === 1) return 'y'
  if (height === 1) return 'x'
  const { columns } = grid
  const topLeft = row * columns + column
  const alongX = Math.max(lineStray(grid, topLeft, 1, width, limits), lineStray(grid, topLeft + height * columns, 1, width, limits))
  const alongY = Math.max(lineStray(grid, topLeft, columns, height, limits), lineStray(grid, topLeft + width, columns, height, limits))
  if (alongX === alongY) return width >= height ? 'x' : 'y'
  return alongX > alongY ? 'x' : 'y'
}

/** Blocks of steps between the `count` lines of one axis. None crosses the edge of the box, where the texture coordinate is 0 or 1. */
function blocksAlong(count: number, coordinate: (line: number) => number) {
  const blocks: { first: number; steps: number; isInBox: boolean }[] = []
  const isInside = (line: number) => coordinate(line) >= 0 && coordinate(line) <= 1
  const isStepInBox = (line: number) => isInside(line) && isInside(line + 1)
  let first = 0
  for (let line = 1; line < count; line++) {
    const isEnd = line === count - 1 || line - first === BLOCK || isStepInBox(line) !== isStepInBox(first)
    if (!isEnd) continue
    blocks.push({ first, steps: line - first, isInBox: isStepInBox(first) })
    first = line
  }
  return blocks
}

/**
 * Joins the cells of `grid` where nothing left out strays past the tolerances:
 * its place by `tolerance` in the grid's own px, its directions by `turnShare`
 * of the angles above. Yields between short steps and returns the triangles,
 * wound as the plane's own. No cell crosses the edge of the plane's box, and
 * the apron's triangles come first.
 */
export function* joinCells(grid: CellGrid, tolerance: number, turnShare: number): Generator<void, TriangleList, void> {
  const { columns, rows, uvs } = grid
  const turn = (degrees: number) => 1 - Math.cos((degrees * turnShare * CHECKED * Math.PI) / 180)
  const limits: Limits = { moved: tolerance * CHECKED, turned: turn(TURN_DEGREES), rowsTurned: turn(TANGENT_DEGREES) }
  let cells: Cell[] = []
  const split = (cell: Cell): void => {
    const isOne = (cell.width === 1 && cell.height === 1) || drawsAsOne(grid, cell, limits)
    if (isOne) {
      cells.push(cell)
      return
    }
    const axis = splitAxis(grid, cell, limits)
    const half = (axis === 'x' ? cell.width : cell.height) >> 1
    if (axis === 'x') {
      split({ ...cell, width: half })
      split({ ...cell, column: cell.column + half, width: cell.width - half })
    } else {
      split({ ...cell, height: half })
      split({ ...cell, row: cell.row + half, height: cell.height - half })
    }
  }
  const across = blocksAlong(columns, (i) => uvs[i * 2] ?? 0)
  const down = blocksAlong(rows, (i) => uvs[i * columns * 2 + 1] ?? 0)
  const apron: Cell[] = []
  const inBox: Cell[] = []
  for (const y of down) {
    for (const x of across) {
      cells = x.isInBox && y.isInBox ? inBox : apron
      split({ column: x.first, row: y.first, width: x.steps, height: y.steps })
      yield
    }
  }
  cells = [...apron, ...inBox]

  const kept = new Uint8Array(columns * rows)
  for (const { column, row, width, height } of cells) {
    const topLeft = row * columns + column
    for (const i of [topLeft, topLeft + width, topLeft + height * columns, topLeft + height * columns + width]) kept[i] = 1
  }
  yield

  // A joined cell never takes more triangles than the cells it joins.
  const triangles = new Uint32Array((columns - 1) * (rows - 1) * 6)
  let count = 0
  const triangle = (a: number, b: number, c: number) => {
    triangles[count] = a
    triangles[count + 1] = b
    triangles[count + 2] = c
    count += 3
  }
  /** The kept vertices from `first`, `steps` apart by `step`, both ends included. */
  const edge = (first: number, step: number, steps: number): number[] => {
    const line: number[] = []
    for (let k = 0; k <= steps; k++) if (kept[first + k * step]) line.push(first + k * step)
    return line
  }
  /** Fills the half of a cell between two edges that start at one corner. */
  const fillHalf = (from: readonly number[], to: readonly number[]) => {
    let i = 0
    let j = 1
    while (i < from.length - 1 || j < to.length - 1) {
      const a = from[i] ?? 0
      const b = to[j] ?? 0
      // A triangle on one edge alone would have no area, so the first step leaves the shared corner along `from`.
      const stepsFrom = i === 0 || j === to.length - 1 || (i < from.length - 1 && i / (from.length - 1) <= j / (to.length - 1))
      if (stepsFrom) triangle(a, b, from[++i] ?? 0)
      else triangle(a, b, to[++j] ?? 0)
    }
  }
  let done = 0
  let boxFirst = 0
  for (const { column, row, width, height } of cells) {
    if (done === apron.length) boxFirst = count
    const topLeft = row * columns + column
    const bottomRight = topLeft + height * columns + width
    fillHalf(edge(topLeft, 1, width), edge(topLeft, columns, height))
    fillHalf(edge(bottomRight, -1, width), edge(bottomRight, -columns, height))
    if (++done % 256 === 0) yield
  }
  return { indices: triangles.slice(0, count), box: { first: boxFirst, count: count - boxFirst } }
}

// ── when a mesh joins ──────────────────────────────────────────────────

// A mesh that eases to a stop moves less than the plane notices for a few
// frames before it rests, and an app may pause a bend between two steps.
const REST_MS = 250
// The longest a slice of idle time works before it starts no further step. The
// longest step for the materials page's shapes took 1.6 ms (Node 26, M4 Max,
// 2026-12-27), so a slice stays under half a frame at 60 a second.
const SLICE_MS = 6
// The longest the work waits for idle time on a page that leaves none.
const IDLE_WAIT_MS = 1000
// Cells wider and taller than this on average, in device px, have little to gain. With four
// samples a pixel under square cells is shaded about 5 times at 2 px, 1.6 at 12
// and 1.3 at 24, counted over a grid with four runs for each 2 × 2 px block a
// triangle touches.
const SMALL_CELL_PX = 12
// A list that saves less than this share is not worth its memory.
const WORTH_JOINING = 0.25
// A mesh shown this many times smaller than its list was made for gets a new one.
const SHRINK = 2

/** How a mesh is shown: its largest size in device px per px of its own, and its largest scale over its smallest. */
export interface ShownSize {
  readonly scale: number
  readonly stretch: number
}

interface Rest {
  version: number
  since: number
  /** What the last finished work was made for, whether or not it gave a list. */
  made: ShownSize | null
  /** What the work under way is for. */
  making: ShownSize | null
}

const rests = new WeakMap<GpuGeometry, Rest>()

/** Work for one mesh: runs one short step and says whether it is over. */
type Work = () => boolean
// All meshes share one queue, so cards that come to rest together share one slice at a time.
const queue: Work[] = []

function runQueue(endsAt: number): void {
  try {
    do {
      const work = queue.shift()
      if (work && !work()) queue.unshift(work)
    } while (queue.length > 0 && performance.now() < endsAt)
  } finally {
    // Work that throws is dropped, and the rest goes on.
    if (queue.length > 0) whenIdle()
  }
}

function whenIdle(): void {
  if ('requestIdleCallback' in globalThis) {
    requestIdleCallback((idle) => {
      const timeLeft = idle.didTimeout ? SLICE_MS : Math.min(SLICE_MS, idle.timeRemaining())
      runQueue(performance.now() + timeLeft)
    }, { timeout: IDLE_WAIT_MS })
  } else setTimeout(() => { runQueue(performance.now() + SLICE_MS) }, 0)
}

function gridOf(geometry: GpuGeometry, directions: CellGrid['directions']): CellGrid | null {
  const { positions, uvs, vertexCount } = geometry
  const columns = planeColumns(uvs)
  return columns ? { columns, rows: vertexCount / columns, positions, uvs, directions } : null
}

function hasSmallCells({ bounds }: GpuGeometry, { columns, rows }: CellGrid, scale: number): boolean {
  const width = ((bounds.maxX - bounds.minX) * scale) / (columns - 1)
  const height = ((bounds.maxY - bounds.minY) * scale) / (rows - 1)
  return Math.min(width, height) < SMALL_CELL_PX
}

function startJoining(geometry: GpuGeometry, rest: Rest, grid: CellGrid, shown: ShownSize): void {
  const { version } = rest
  const steps = joinCells(grid, STRAY_PX / (shown.scale * GROWTH), 1 / (shown.stretch * GROWTH))
  rest.making = shown
  queue.push(() => {
    const isStale = geometry.positionsVersion !== version || rest.making !== shown
    if (isStale) return true
    const step = steps.next()
    if (!step.done) return false
    rest.making = null
    rest.made = shown
    const isWorthIt = step.value.indices.length <= geometry.indices.length * (1 - WORTH_JOINING)
    geometry.drawTriangles(isWorthIt ? step.value : null)
    return true
  })
  if (queue.length === 1) whenIdle()
}

/** Whether work done for `made` still keeps the tolerances for `shown`. */
function holds(made: ShownSize | null, shown: ShownSize): boolean {
  return made !== null && shown.scale <= made.scale * GROWTH && shown.stretch <= made.stretch * GROWTH
}

/**
 * Keeps the triangles `geometry` draws fit for this frame: a joined list once
 * its bend has rested, every cell when the bend changed, when it is shown
 * larger than the list allows, or when it may not join.
 */
export function updateJoinedCells(geometry: GpuGeometry, mayJoin: boolean, shown: ShownSize, nowMs: number): void {
  const rest = rests.get(geometry) ?? { version: -1, since: nowMs, made: null, making: null }
  rests.set(geometry, rest)
  const hasMoved = rest.version !== geometry.positionsVersion
  if (hasMoved) {
    rest.version = geometry.positionsVersion
    rest.since = nowMs
  }
  const mayKeep = mayJoin && !hasMoved
  if (!mayKeep || !holds(rest.making, shown)) rest.making = null
  if (rest.made && (!mayKeep || !holds(rest.made, shown))) {
    rest.made = null
    geometry.drawTriangles(null)
  }
  const isMade = rest.made !== null && shown.scale * SHRINK >= rest.made.scale
  const canStart = mayJoin && !isMade && !rest.making && nowMs - rest.since >= REST_MS
  if (!canStart) return
  const directions = planeNormalsOf(geometry)
  // A bent mesh whose directions are still filling asks again at its next draw.
  if (geometry.deformed && !directions) return
  const grid = gridOf(geometry, geometry.deformed ? directions : null)
  if (grid && hasSmallCells(geometry, grid, shown.scale)) startJoining(geometry, rest, grid, shown)
  else rest.made = shown
}

/**
 * The largest size, in device px per px of the mesh, that `mvp` gives any
 * direction at any corner of `bounds`. The corner nearest the camera of a
 * tilted card is shown larger than its middle.
 */
export function screenScale({ minX, minY, minZ, maxX, maxY, maxZ }: Aabb, mvp: Mat4, { width, height, dpr }: Pick<ViewportState, 'width' | 'height' | 'dpr'>): number {
  const at = (i: number) => mvp[i] ?? 0
  let largest = 0
  for (let corner = 0; corner < 8; corner++) {
    const x = corner & 1 ? maxX : minX
    const y = corner & 2 ? maxY : minY
    const z = corner & 4 ? maxZ : minZ
    const clip = (row: number) => at(row) * x + at(row + 4) * y + at(row + 8) * z + at(row + 12)
    const w = Math.max(clip(3), 1e-6)
    let across = 0
    let down = 0
    let both = 0
    for (let axis = 0; axis < 12; axis += 4) {
      const dx = ((at(axis) - (clip(0) / w) * at(axis + 3)) / w) * (width / 2)
      const dy = ((at(axis + 1) - (clip(1) / w) * at(axis + 3)) / w) * (height / 2)
      across += dx * dx
      down += dy * dy
      both += dx * dy
    }
    // The longest radius of the ellipse that a unit sphere of the mesh projects to.
    largest = Math.max(largest, Math.sqrt((across + down) / 2 + Math.hypot((across - down) / 2, both)))
  }
  return largest * dpr
}
