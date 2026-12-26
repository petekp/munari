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
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1)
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
  /** Reads the directions of `positions` after each axis is multiplied by `scale`. */
  update(positions: ArrayLike<number>, scale?: readonly [number, number, number]): void
}

const UNSCALED = [1, 1, 1] as const

/** Directions for a grid of `columns` × `rows` vertices, stored row by row from the top left. */
export function createPlaneNormals(columns: number, rows: number): PlaneNormals {
  const values = new Float32Array(columns * rows * 4)
  const across = new Float32Array(columns * rows * 3)
  const down = new Float32Array(columns * rows * 3)
  // One line's chords, each a unit vector and a length, and the turns between
  // them, padded by two straight vertices at each end.
  const longest = Math.max(columns, rows)
  const chords = new Float64Array(longest * 4)
  const lengths = new Float64Array(longest)
  const turns = new Float64Array((longest + 4) * 3)
  const own = new Float64Array(longest + 4)
  const smooth = new Float64Array(longest)
  let [scaleX, scaleY, scaleZ]: readonly [number, number, number] = UNSCALED

  /** How far vertex `j` turns the way vertex `k` does, as a share of `k`'s turn. */
  function shared(k: number, j: number): number {
    const a = (k + 2) * 3
    const b = (j + 2) * 3
    const dot = (turns[a] ?? 0) * (turns[b] ?? 0) + (turns[a + 1] ?? 0) * (turns[b + 1] ?? 0) + (turns[a + 2] ?? 0) * (turns[b + 2] ?? 0)
    return dot === 0 ? 0 : dot / (own[k + 2] ?? 1)
  }

  /** The mean length of the two chords that meet at `k`. */
  const span = (k: number) => ((lengths[k - 1] ?? 0) + (lengths[k] ?? 0)) / 2

  /** `shared`, or the share of `k`'s turn per px where that is larger, so uneven cells on one arc count alike. */
  function sameCurve(k: number, j: number): number {
    const share = shared(k, j)
    return share === 0 ? 0 : share * Math.max(1, span(k) / span(j))
  }

  /** How far vertex `k` belongs to a curve along its line. */
  function smoothness(k: number, count: number): number {
    const turned = Math.sqrt(own[k + 2] ?? 0)
    if (turned <= CREASE_FROM) return 1
    const before = sameCurve(k, k - 1)
    const after = sameCurve(k, k + 1)
    // Past the line's last cell nothing says the plane is flat, so the vertex there may be mid-curve.
    const starts = Math.min(ramp(CURVE_START_FROM, CURVE_START_FULL, k === 1 ? after : shared(k, k + 1)), ramp(SAME_CURVE_FROM, SAME_CURVE_FULL, sameCurve(k, k + 2)))
    const ends = Math.min(ramp(CURVE_START_FROM, CURVE_START_FULL, k === count - 2 ? before : shared(k, k - 1)), ramp(SAME_CURVE_FROM, SAME_CURVE_FULL, sameCurve(k, k - 2)))
    const inside = ramp(SAME_CURVE_FROM, SAME_CURVE_FULL, Math.min(before, after))
    const curved = Math.max(inside, starts, ends) * (1 - ramp(CORNER_FROM, CORNER_FULL, turned))
    return 1 - (1 - curved) * ramp(CREASE_FROM, CREASE_FULL, turned)
  }

  /** Writes a unit vector along (x, y, z) at vertex `i` of `tangents`. */
  function writeUnit(tangents: Float32Array, i: number, x: number, y: number, z: number): void {
    const scale = 1 / Math.max(Math.sqrt(x * x + y * y + z * z), 1e-12)
    tangents[i * 3] = x * scale
    tangents[i * 3 + 1] = y * scale
    tangents[i * 3 + 2] = z * scale
  }

  function measure(positions: ArrayLike<number>, first: number, step: number, count: number): void {
    for (let k = 0; k < count - 1; k++) {
      const a = (first + k * step) * 3
      const b = a + step * 3
      const x = ((positions[b] ?? 0) - (positions[a] ?? 0)) * scaleX
      const y = ((positions[b + 1] ?? 0) - (positions[a + 1] ?? 0)) * scaleY
      const z = ((positions[b + 2] ?? 0) - (positions[a + 2] ?? 0)) * scaleZ
      const length = Math.sqrt(x * x + y * y + z * z)
      const scale = length > 0 ? 1 / length : 0
      chords[k * 4] = x * scale
      chords[k * 4 + 1] = y * scale
      chords[k * 4 + 2] = z * scale
      lengths[k] = length
    }
    turns.fill(0, (count + 1) * 3, (count + 4) * 3)
    for (let k = 1; k < count - 1; k++) {
      const c = k * 4
      const ax = chords[c - 4] ?? 0
      const ay = chords[c - 3] ?? 0
      const az = chords[c - 2] ?? 0
      const bx = chords[c] ?? 0
      const by = chords[c + 1] ?? 0
      const bz = chords[c + 2] ?? 0
      const facing = ax * bx + ay * by + az * bz
      const half = 1 / Math.max(1 + facing, 1e-6)
      const x = (ay * bz - az * by) * half
      const y = (az * bx - ax * bz) * half
      const z = (ax * by - ay * bx) * half
      const at = (k + 2) * 3
      turns[at] = x
      turns[at + 1] = y
      turns[at + 2] = z
      // Folded shut, the chords run back along each other and their cross product is 0.
      own[k + 2] = facing < 0 ? (1 - facing) * half : x * x + y * y + z * z
    }
  }

  /** Writes the tangents of the line of `count` vertices from `first`, `step` apart, and lowers their smoothness to the line's. */
  function follow(positions: ArrayLike<number>, first: number, step: number, count: number, tangents: Float32Array): void {
    measure(positions, first, step, count)
    for (let k = 1; k < count - 1; k++) {
      const before = lengths[k - 1] ?? 0
      const after = lengths[k] ?? 0
      let a = 1
      let b = 1
      if (before > 0 && after > 0) {
        smooth[k] = smoothness(k, count)
        // A vertex inside an arc turns by half the arc of the cell on each
        // side, and one where the arc meets a flat stretch by half of one. The
        // turn left after the inner cell's share tells for the line's last cell.
        const towardBefore = shared(k, k - 1)
        const towardAfter = shared(k, k + 1)
        const bentBefore = Math.min(Math.max(k === 1 ? 2 - towardAfter : 2 * towardBefore, 0), 1)
        const bentAfter = Math.min(Math.max(k === count - 2 ? 2 - towardBefore : 2 * towardAfter, 0), 1)
        if (bentBefore + bentAfter > 0) {
          a = bentAfter * after
          b = bentBefore * before
        }
      } else smooth[k] = 0
      const c = k * 4
      writeUnit(
        tangents, first + k * step,
        (chords[c - 4] ?? 0) * a + (chords[c] ?? 0) * b,
        (chords[c - 3] ?? 0) * a + (chords[c + 1] ?? 0) * b,
        (chords[c - 2] ?? 0) * a + (chords[c + 2] ?? 0) * b,
      )
    }
    finishEnd(tangents, first, step, count, 0, 1, 0)
    finishEnd(tangents, first, step, count, count - 1, count - 2, count - 2)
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
  function finishEnd(tangents: Float32Array, first: number, step: number, count: number, end: number, inner: number, chord: number): void {
    const x = chords[chord * 4] ?? 0
    const y = chords[chord * 4 + 1] ?? 0
    const z = chords[chord * 4 + 2] ?? 0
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
  function settleCorners(): void {
    if (columns < 3 || rows < 3) return
    const last = columns * rows - 1
    const corners = [[0, columns + 1], [columns - 1, 2 * columns - 2], [last - columns + 1, last - 2 * columns + 2], [last, last - columns - 1]] as const
    for (const [corner, inside] of corners) {
      values[corner * 4 + 3] = Math.min(values[corner * 4 + 3] ?? 0, values[inside * 4 + 3] ?? 0)
    }
  }

  return {
    values,
    update(positions, scale = UNSCALED) {
      ;[scaleX, scaleY, scaleZ] = scale
      values.fill(1)
      for (let row = 0; row < rows; row++) follow(positions, row * columns, 1, columns, across)
      for (let column = 0; column < columns; column++) follow(positions, column, columns, rows, down)
      for (let i = 0; i < columns * rows; i++) {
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
      settleCorners()
    },
  }
}
