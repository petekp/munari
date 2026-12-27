// Surface normal law — the direction a bent plane faces at each vertex, and
// how far a finish may blend that direction across the triangles there.
//
// The law: a plane is a grid, so the direction at a vertex comes from the
// curves its row and its column draw through it. The tangent of the circle
// through three neighbouring vertices is exact on a cylinder, whatever the
// spacing. Where a curve meets a flat stretch, the vertex keeps the flat
// stretch's direction, so the curve does not tint it. A curve turns the same
// way at three or more vertices in a row, and starts and ends with turns no
// larger than the ones inside it. A fold turns at one vertex, or at two when
// it falls inside a cell. So a vertex whose neighbours do not turn with it is
// a crease: its smoothness is 0, and the finish lights each triangle there by
// the triangle's own direction. The rule compares turns with each other, so a
// curl stays smooth as it opens, with nothing for a developer to set. An arc
// under four cells, or a wave under nine cells long, reads as folds.
//
// The fault, 2026-12-26: a finish on `/gpu` took one direction per triangle,
// so a highlight crossed a curl in steps. On three.js a bent mesh kept the
// flat plane's normals, so a highlight did not follow the bend at all.
//
// Ownership: this module owns the directions, for both bindings. Each binding
// owns their storage: gpu/planeNormals.ts the vertex buffer, and
// finishNormals.ts the three.js attribute.

// tan(half the turn) at 0.5 and 4 degrees. A lone turn sharpens into a crease
// between them, because a fold that opens across a curl would otherwise
// change the light on the curl in one frame (7 degrees on a 20 px cell of an
// 80 px radius).
const CREASE_FROM = 0.0044
const CREASE_FULL = 0.0349
// Inside a curve, a neighbour turning at least this share as far belongs to
// it. The ends of an arc two cells long turn half as far as its middle, so
// full smoothness has to start below 0.5.
const SAME_CURVE_FROM = 0.2
const SAME_CURVE_FULL = 0.4
// Where a curve starts from a flat stretch, the next vertex turns at least as
// far as the first. A fold beside a curl turns further than the curl does.
const CURVE_START_FROM = 0.5
const CURVE_START_FULL = 0.9
// tan(half the turn) at 45 and 75 degrees. A tube of flat walls turns 90
// degrees at every vertex, and its corners are creases.
const CORNER_FROM = 0.414
const CORNER_FULL = 0.767

function ramp(from: number, to: number, value: number): number {
  if (value <= from) return 0
  if (value >= to) return 1
  const t = (value - from) / (to - from)
  return t * t * (3 - 2 * t)
}

/**
 * Vertices per row of a plane stored row by row from the top left, read from
 * its uvs, or 0 when they do not lay out such a grid.
 */
export function planeColumns(uvs: ArrayLike<number>): number {
  const count = uvs.length / 2
  let columns = 1
  while (columns < count && uvs[columns * 2 + 1] === uvs[1]) columns++
  if (columns < 2 || count < columns * 2 || count % columns !== 0) return 0
  for (let i = 0; i < count; i++) {
    const column = i % columns
    const first = i - column
    const inGrid = uvs[i * 2] === uvs[column * 2] && uvs[i * 2 + 1] === uvs[first * 2 + 1]
    const pastLeft = column === 0 || (uvs[i * 2] ?? 0) > (uvs[i * 2 - 2] ?? 0)
    const belowLast = first === 0 || (uvs[i * 2 + 1] ?? 0) < (uvs[(i - columns) * 2 + 1] ?? 0)
    if (!inGrid || !pastLeft || !belowLast) return 0
  }
  return columns
}

/** The directions of a plane's vertices, kept in one array that each update rewrites. */
export interface PlaneNormals {
  /** Per vertex: the unit normal in the plane's own frame, then its smoothness, 1 on a curve and 0 at a crease. */
  readonly values: Float32Array<ArrayBuffer>
  /** How many parts `updatePart` splits an update into: each row, each column, then each row's directions. */
  readonly parts: number
  /** Does one part of an update. `values` are whole once every part from 0 up has run on the same positions. */
  updatePart(part: number, positions: ArrayLike<number>, scale?: readonly [number, number, number]): void
  /** Reads the directions of `positions` after each axis is multiplied by `scale`. */
  update(positions: ArrayLike<number>, scale?: readonly [number, number, number]): void
}

const UNSCALED = [1, 1, 1] as const

// These functions take the line they work on instead of closing over it. Every
// mesh then runs the same functions, so code the browser compiled for one mesh
// still fits the next.

/** One row or column of the grid, rewritten for each. */
interface Line {
  /** Unit vectors between neighbouring vertices, and their lengths. */
  readonly chords: Float64Array
  readonly lengths: Float64Array
  readonly turns: Float64Array
  /** Each turn's product with itself, and with the turn at the next vertex. */
  readonly own: Float64Array
  readonly withNext: Float64Array
  readonly smooth: Float64Array
}

function createLine(count: number): Line {
  return {
    chords: new Float64Array(count * 3),
    lengths: new Float64Array(count),
    turns: new Float64Array(count * 3),
    own: new Float64Array(count),
    withNext: new Float64Array(count),
    smooth: new Float64Array(count),
  }
}

/**
 * The line every mesh works on, one after another. It is never let go: the
 * browser throws the compiled code away once the last line that code ran on is
 * collected, and the next mesh would run the slow way until it is compiled again.
 */
let working: Line | undefined

function lineOf(count: number): Line {
  if (!working || working.lengths.length < count) working = createLine(count)
  return working
}

function measure(line: Line, positions: ArrayLike<number>, first: number, step: number, count: number, scale: readonly [number, number, number]): void {
  const { chords, lengths, turns, own, withNext } = line
  const [scaleX, scaleY, scaleZ] = scale
  let at = first * 3
  let px = positions[at] ?? 0
  let py = positions[at + 1] ?? 0
  let pz = positions[at + 2] ?? 0
  // The chord and the turn before this one.
  let ax = 0
  let ay = 0
  let az = 0
  let tx = 0
  let ty = 0
  let tz = 0
  for (let k = 0; k < count - 1; k++) {
    at += step * 3
    const qx = positions[at] ?? 0
    const qy = positions[at + 1] ?? 0
    const qz = positions[at + 2] ?? 0
    const x = (qx - px) * scaleX
    const y = (qy - py) * scaleY
    const z = (qz - pz) * scaleZ
    px = qx
    py = qy
    pz = qz
    const length = Math.sqrt(x * x + y * y + z * z)
    // A position that is no finite number leaves a chord with no length, so it creases its neighbours and spreads no NaN.
    const measured = length > 0 && length < Infinity
    const unit = measured ? 1 / length : 0
    const bx = measured ? x * unit : 0
    const by = measured ? y * unit : 0
    const bz = measured ? z * unit : 0
    chords[k * 3] = bx
    chords[k * 3 + 1] = by
    chords[k * 3 + 2] = bz
    lengths[k] = measured ? length : 0
    if (k > 0) {
      const facing = ax * bx + ay * by + az * bz
      const half = 1 / Math.max(1 + facing, 1e-6)
      const ux = (ay * bz - az * by) * half
      const uy = (az * bx - ax * bz) * half
      const uz = (ax * by - ay * bx) * half
      turns[k * 3] = ux
      turns[k * 3 + 1] = uy
      turns[k * 3 + 2] = uz
      // Folded shut, the chords run back along each other and their cross product is 0.
      own[k] = facing < 0 ? (1 - facing) * half : ux * ux + uy * uy + uz * uz
      withNext[k - 1] = tx * ux + ty * uy + tz * uz
      tx = ux
      ty = uy
      tz = uz
    }
    ax = bx
    ay = by
    az = bz
  }
  // The line's last vertex does not turn.
  withNext[count - 2] = 0
}

/** The mean length of the two chords that meet at `k`. */
function span({ lengths }: Line, k: number): number {
  return ((lengths[k - 1] ?? 0) + (lengths[k] ?? 0)) / 2
}

/** `share` of `k`'s turn at vertex `j`, or that share per px where it is larger, so uneven cells on one arc count alike. */
function sameCurve(line: Line, k: number, j: number, share: number): number {
  return share === 0 ? 0 : share * Math.max(1, span(line, k) / span(line, j))
}

/** `sameCurve` for a vertex `j` two away from `k`, which is straight past the line's ends. */
function farCurve(line: Line, k: number, j: number, count: number): number {
  if (j < 1 || j > count - 2) return 0
  const { turns, own } = line
  const a = k * 3
  const b = j * 3
  const product = (turns[a] ?? 0) * (turns[b] ?? 0) + (turns[a + 1] ?? 0) * (turns[b + 1] ?? 0) + (turns[a + 2] ?? 0) * (turns[b + 2] ?? 0)
  return ramp(SAME_CURVE_FROM, SAME_CURVE_FULL, sameCurve(line, k, j, product / (own[k] ?? 1)))
}

/** How far vertex `k`, which turns by `turned`, belongs to a curve along its line. */
function smoothness(line: Line, k: number, count: number, turned: number, towardBefore: number, towardAfter: number): number {
  const before = sameCurve(line, k, k - 1, towardBefore)
  const after = sameCurve(line, k, k + 1, towardAfter)
  let curved = ramp(SAME_CURVE_FROM, SAME_CURVE_FULL, Math.min(before, after))
  // Past the line's last cell nothing says the plane is flat, so the vertex there may be mid-curve.
  const starts = ramp(CURVE_START_FROM, CURVE_START_FULL, k === 1 ? after : towardAfter)
  if (starts > curved) curved = Math.max(curved, Math.min(starts, farCurve(line, k, k + 2, count)))
  const ends = ramp(CURVE_START_FROM, CURVE_START_FULL, k === count - 2 ? before : towardBefore)
  if (ends > curved) curved = Math.max(curved, Math.min(ends, farCurve(line, k, k - 2, count)))
  curved *= 1 - ramp(CORNER_FROM, CORNER_FULL, turned)
  return 1 - (1 - curved) * ramp(CREASE_FROM, CREASE_FULL, turned)
}

/** Writes a unit vector along (x, y, z) at vertex `i` of `tangents`. */
function writeUnit(tangents: Float32Array, i: number, x: number, y: number, z: number): void {
  const scale = 1 / Math.max(Math.sqrt(x * x + y * y + z * z), 1e-12)
  tangents[i * 3] = x * scale
  tangents[i * 3 + 1] = y * scale
  tangents[i * 3 + 2] = z * scale
}

/** A turn's product with a neighbour's as a share of its product with itself, which is `square`. A straight vertex shares nothing. */
function shareOf(product: number | undefined, square: number): number {
  return square > 0 && product ? product / square : 0
}

/** Writes the tangents of the line of `count` vertices from `first`, `step` apart, and lowers their smoothness to the line's. */
function follow(line: Line, positions: ArrayLike<number>, first: number, step: number, count: number, tangents: Float32Array, values: Float32Array, scale: readonly [number, number, number]): void {
  const { chords, lengths, own, withNext, smooth } = line
  measure(line, positions, first, step, count, scale)
  for (let k = 1; k < count - 1; k++) {
    const before = lengths[k - 1] ?? 0
    const after = lengths[k] ?? 0
    let a = 1
    let b = 1
    let soft = 0
    if (before > 0 && after > 0) {
      const square = own[k] ?? 0
      const towardBefore = shareOf(withNext[k - 1], square)
      const towardAfter = shareOf(withNext[k], square)
      const turned = Math.sqrt(square)
      soft = turned > CREASE_FROM ? smoothness(line, k, count, turned, towardBefore, towardAfter) : 1
      // A vertex inside an arc turns by half the arc of the cell on each
      // side, and one where the arc meets a flat stretch by half of one. The
      // turn left after the inner cell's share tells for the line's last cell.
      const bentBefore = Math.min(Math.max(k === 1 ? 2 - towardAfter : 2 * towardBefore, 0), 1)
      const bentAfter = Math.min(Math.max(k === count - 2 ? 2 - towardBefore : 2 * towardAfter, 0), 1)
      if (bentBefore + bentAfter > 0) {
        a = bentAfter * after
        b = bentBefore * before
      }
    }
    smooth[k] = soft
    const c = k * 3
    writeUnit(
      tangents, first + k * step,
      (chords[c - 3] ?? 0) * a + (chords[c] ?? 0) * b,
      (chords[c - 2] ?? 0) * a + (chords[c + 1] ?? 0) * b,
      (chords[c - 1] ?? 0) * a + (chords[c + 2] ?? 0) * b,
    )
  }
  finishEnd(line, tangents, first, step, count, 0, 1, 0)
  finishEnd(line, tangents, first, step, count, count - 1, count - 2, count - 2)
  for (let k = 0; k < count; k++) {
    const at = (first + k * step) * 4 + 3
    values[at] = Math.min(values[at] ?? 1, smooth[k] ?? 1)
  }
}

/**
 * An end carries the curve on past its last chord. Where that chord meets a
 * crease it cannot tell which face the end is on, so the end is only as
 * smooth as its neighbour.
 */
function finishEnd(line: Line, tangents: Float32Array, first: number, step: number, count: number, end: number, inner: number, chord: number): void {
  const { chords, lengths, smooth } = line
  const x = chords[chord * 3] ?? 0
  const y = chords[chord * 3 + 1] ?? 0
  const z = chords[chord * 3 + 2] ?? 0
  const carry = count > 2 ? (smooth[inner] ?? 0) : 0
  smooth[end] = !((lengths[chord] ?? 0) > 0) ? 0 : count > 2 ? carry : 1
  const at = (first + inner * step) * 3
  const tx = tangents[at] ?? 0
  const ty = tangents[at + 1] ?? 0
  const tz = tangents[at + 2] ?? 0
  const along = 2 * (tx * x + ty * y + tz * z)
  writeUnit(
    tangents, first + end * step,
    x + (along * x - tx - x) * carry, y + (along * y - ty - y) * carry, z + (along * z - tz - z) * carry,
  )
}

/** A fold through a corner of the plane turns neither line there; the vertex diagonally inside shows it. */
function settleCorners(values: Float32Array, columns: number, rows: number): void {
  if (columns < 3 || rows < 3) return
  const last = columns * rows - 1
  const corners = [[0, columns + 1], [columns - 1, 2 * columns - 2], [last - columns + 1, last - 2 * columns + 2], [last, last - columns - 1]] as const
  for (const [corner, inside] of corners) {
    values[corner * 4 + 3] = Math.min(values[corner * 4 + 3] ?? 0, values[inside * 4 + 3] ?? 0)
  }
}

/** Writes the direction each pair of tangents faces for vertices `first` to `end`, and a crease where they leave none. */
function writeDirections(values: Float32Array, across: Float32Array, down: Float32Array, first: number, end: number): void {
  for (let i = first; i < end; i++) {
    const ax = across[i * 3] ?? 0
    const ay = across[i * 3 + 1] ?? 0
    const az = across[i * 3 + 2] ?? 0
    const dx = down[i * 3] ?? 0
    const dy = down[i * 3 + 1] ?? 0
    const dz = down[i * 3 + 2] ?? 0
    const x = dy * az - dz * ay
    const y = dz * ax - dx * az
    const z = dx * ay - dy * ax
    const length = Math.sqrt(x * x + y * y + z * z)
    const faces = length > 1e-6
    values[i * 4] = faces ? x / length : 0
    values[i * 4 + 1] = faces ? y / length : 0
    values[i * 4 + 2] = faces ? z / length : 1
    if (!faces) values[i * 4 + 3] = 0
  }
}

/** Directions for a grid of `columns` × `rows` vertices, stored row by row from the top left. */
export function createPlaneNormals(columns: number, rows: number): PlaneNormals {
  const values = new Float32Array(columns * rows * 4)
  const across = new Float32Array(columns * rows * 3)
  const down = new Float32Array(columns * rows * 3)
  const parts = rows + columns + rows
  const updatePart = (part: number, positions: ArrayLike<number>, scale: readonly [number, number, number] = UNSCALED) => {
    const line = lineOf(Math.max(columns, rows))
    if (part === 0) values.fill(1)
    if (part < rows) follow(line, positions, part * columns, 1, columns, across, values, scale)
    else if (part < rows + columns) follow(line, positions, part - rows, columns, rows, down, values, scale)
    else {
      const first = (part - rows - columns) * columns
      writeDirections(values, across, down, first, first + columns)
    }
    if (part === parts - 1) settleCorners(values, columns, rows)
  }
  return {
    values,
    parts,
    updatePart,
    update(positions, scale) {
      for (let part = 0; part < parts; part++) updatePart(part, positions, scale)
    },
  }
}
