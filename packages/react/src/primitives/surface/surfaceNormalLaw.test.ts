import { describe, expect, it } from 'vitest'
import { createPlaneNormals, planeColumns } from './surfaceNormalLaw'

type Point = readonly [x: number, y: number, z: number]
type Bend = (x: number, y: number) => Point

const DEGREES = Math.PI / 180

const even = (cells: number, side: number) => Array.from({ length: cells + 1 }, (_, i) => (i / cells) * side)

const cross = (a: Point, b: Point): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const from = (a: Point, b: Point): Point => [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
const unit = (a: Point): Point => {
  const length = Math.hypot(...a)
  return [a[0] / length, a[1] / length, a[2] / length]
}
const degreesBetween = (a: Point, b: Point) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) / DEGREES

function bent(xs: readonly number[], ys: readonly number[], bend: Bend) {
  const positions = Float32Array.from(ys.flatMap((y) => xs.flatMap((x) => bend(x, -y))))
  const normals = createPlaneNormals(xs.length, ys.length)
  normals.update(positions)
  const at = (i: number): Point => [positions[i * 3] ?? 0, positions[i * 3 + 1] ?? 0, positions[i * 3 + 2] ?? 0]
  const smoothness = Array.from({ length: xs.length * ys.length }, (_, i) => normals.values[i * 4 + 3] ?? Number.NaN)
  return { at, smoothness, values: normals.values }
}

function worstDirection(xs: readonly number[], ys: readonly number[], bend: Bend, expected: (x: number, y: number, corners: readonly Point[]) => Point | null) {
  const { at, smoothness, values } = bent(xs, ys, bend)
  const flatAt = (i: number): Point => [xs[i % xs.length] ?? 0, ys[Math.floor(i / xs.length)] ?? 0, 0]
  let worst = 0
  let compared = 0
  for (let row = 0; row + 1 < ys.length; row++) {
    for (let column = 0; column + 1 < xs.length; column++) {
      const a = row * xs.length + column
      const c = a + xs.length
      for (const corners of [[a, c, a + 1], [a + 1, c, c + 1]] as const) {
        const [p, q, r] = corners
        const face = unit(cross(from(at(p), at(q)), from(at(p), at(r))))
        for (const weights of [[1 / 3, 1 / 3, 1 / 3], [0.96, 0.02, 0.02], [0.02, 0.96, 0.02], [0.02, 0.02, 0.96]] as const) {
          const mix = (value: (vertex: number) => number) => corners.reduce((sum, vertex, k) => sum + (weights[k] ?? 0) * value(vertex), 0)
          const left = 1 - mix((vertex) => smoothness[vertex] ?? 0)
          const along = (axis: 0 | 1 | 2) => mix((vertex) => (values[vertex * 4 + axis] ?? 0) * (smoothness[vertex] ?? 0)) + face[axis] * left
          const want = expected(mix((vertex) => flatAt(vertex)[0]), mix((vertex) => flatAt(vertex)[1]), corners.map(flatAt))
          if (!want) continue
          compared++
          worst = Math.max(worst, degreesBetween(unit([along(0), along(1), along(2)]), want))
        }
      }
    }
  }
  expect(compared).toBeGreaterThan(0)
  return worst
}

function arc(start: number, length: number, degrees: number) {
  const angle = degrees * DEGREES
  const radius = length / angle
  const bend: Bend = (x, y) => {
    if (x <= start) return [x, y, 0]
    const turned = Math.min(x - start, length) / radius
    const past = Math.max(x - start - length, 0)
    return [start + radius * Math.sin(turned) + past * Math.cos(angle), y, radius * (1 - Math.cos(turned)) + past * Math.sin(angle)]
  }
  const direction = (x: number): Point => {
    const turned = Math.min(Math.max(x - start, 0), length) / radius
    return [-Math.sin(turned), 0, Math.cos(turned)]
  }
  return { bend, direction }
}

function fold(across: readonly [x: number, y: number], offset: number, degrees: number) {
  const length = Math.hypot(...across)
  const [nx, ny] = [across[0] / length, across[1] / length]
  const angle = degrees * DEGREES
  const past = (x: number, y: number) => x * nx + y * ny - offset
  const bend: Bend = (x, y) => {
    const reach = Math.max(past(x, -y), 0)
    return [x + nx * reach * (Math.cos(angle) - 1), y - ny * reach * (Math.cos(angle) - 1), reach * Math.sin(angle)]
  }
  const direction = (_x: number, _y: number, corners: readonly Point[]): Point | null => {
    const sides = corners.map(([x, y]) => past(x, y))
    if (sides.every((side) => side <= 1e-6)) return [0, 0, 1]
    if (sides.every((side) => side >= -1e-6)) return [-nx * Math.sin(angle), ny * Math.sin(angle), Math.cos(angle)]
    return null
  }
  return { bend, direction }
}

function turning(degrees: readonly number[], cell = 20) {
  const line = [[0, 0]]
  for (const angle of degrees) {
    const [x = 0, z = 0] = line.at(-1) ?? []
    line.push([x + cell * Math.cos(angle * DEGREES), z + cell * Math.sin(angle * DEGREES)])
  }
  const xs = even(degrees.length, degrees.length * cell)
  const { smoothness, values } = bent(xs, [0, 50, 100], (x, y) => {
    const [px = 0, pz = 0] = line[Math.round(x / cell)] ?? []
    return [px, y, pz]
  })
  expect(values.every(Number.isFinite)).toBe(true)
  return smoothness.slice(0, xs.length)
}

describe('the directions of a bent plane', () => {
  it.each([
    ['a curl in even cells', even(12, 240), arc(0, 240, 170), 0.1],
    ['a cylinder cut into uneven cells', [0, 40, 80, 84, 88, 92, 96, 136, 176], arc(0, 176, 126), 1],
    ['a flat stretch that starts to curl at a vertex', even(12, 240), arc(120, 120, 86), 0.1],
    ['a flat stretch that starts to curl inside a cell', even(12, 240), arc(110, 130, 74), 2.5],
    ['a fold rounded over four cells', [0, 114, 117, 120, 123, 126, 240], arc(114, 12, 90), 0.1],
  ] as const)('follow %s', (_, xs, { bend, direction }, allowed) => {
    expect(worstDirection(xs, even(4, 100), bend, direction)).toBeLessThan(allowed)
  })

  it.each([
    ['along a column of vertices', [1, 0], 120],
    ['inside a column of cells', [1, 0], 127],
    ['at a slant', [0.4, 0.6], 60],
    ['from corner to corner', [160, -240], 0],
  ] as const)('light each face of a fold %s by its own direction', (_, across, offset) => {
    const { bend, direction } = fold(across, offset, 60)
    expect(worstDirection(even(12, 240), even(8, 160), bend, direction)).toBeLessThan(0.01)
  })

  it.each([
    ['beside a curl', [0, 0, 0, 30, 42, 54, 66, 78], 3],
    ['folded shut', [0, 0, 0, 180, 180, 180], 3],
  ] as const)('keep a crease %s sharp', (_, degrees, crease) => {
    const smoothness = turning(degrees)
    expect(smoothness[crease]).toBeCloseTo(0, 5)
    expect(smoothness.filter((value) => value < 1)).toHaveLength(1)
  })

  it('sharpen a fold gradually as it opens', () => {
    const at = (degrees: number) => turning([0, 0, 0, degrees, degrees, degrees])[3] ?? Number.NaN
    expect(at(0)).toBe(1)
    let previous = at(0)
    for (let degrees = 0.1; degrees <= 12; degrees += 0.1) {
      const smoothness = at(degrees)
      expect(smoothness).toBeLessThanOrEqual(previous)
      expect(previous - smoothness).toBeLessThan(0.05)
      previous = smoothness
    }
    expect(previous).toBe(0)
  })
})

describe('a position that is no finite number', () => {
  it.each([NaN, Infinity, -Infinity])('%s leaves every direction finite', (broken) => {
    const { bend } = arc(0, 240, 170)
    const { values } = bent(even(12, 240), even(8, 160), (x, y) => x === 100 && y === -80 ? [x, y, broken] : bend(x, y))
    expect(values.every(Number.isFinite)).toBe(true)
  })
})

describe('planeColumns', () => {
  const grid = [0, 1, 0.4, 1, 1, 1, 0, 0, 0.4, 0, 1, 0]

  it('counts the vertices in a row of a plane', () => {
    expect(planeColumns(grid)).toBe(3)
  })

  it.each([
    ['a triangle fan', [0.5, 0.5, 0, 0, 1, 0, 1, 1]],
    ['rows stored from the bottom', [0, 0, 1, 0, 0, 1, 1, 1]],
    ['a row that is cut short', grid.slice(0, 10)],
    ['one row', grid.slice(0, 6)],
  ])('refuses %s', (_, uvs) => {
    expect(planeColumns(uvs)).toBe(0)
  })
})
