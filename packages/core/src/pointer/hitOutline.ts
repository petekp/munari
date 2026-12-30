// Hit outline — where a drawn mesh stands on its canvas, as a polygon that
// `clip-path` can clip the hit area to (hitArea.ts).
//
// The law: the outline holds every point the mesh draws, and as little else as a
// convex polygon allows. A flat card gives its rounded rectangle, and a bent one the
// hull of its vertices. A mesh that curves inward, such as an arch, so also covers
// the page inside the curve. A mesh that reaches behind the camera gives the box
// `projectedCover` finds.
//
// The outline of a mesh with many vertices comes from the highest and lowest vertex
// in each of `COLUMNS` columns, so it can miss a sliver of a curved edge. The gate
// then finds the pointer outside every outline and takes the whole canvas for as long.
//
// Ownership: pure geometry. Each binding gives its meshes and its camera.

import { projectedCover, type ClipCorner } from '../transfer/landing'

/** Points around a convex polygon, x then y, in CSS px of the canvas's box. */
export type HitOutline = readonly number[]

export interface CanvasBox {
  readonly width: number
  readonly height: number
}

// A curved edge 640 px long is cut into chords of 10 px, which stand off it by 0.1 px at a radius of 125 px.
const COLUMNS = 64

// Chords per corner. At a radius of 24 px they stand 0.12 px inside the arc.
const CORNER_CHORDS = 8

/** Homogeneous depth below which a vertex counts as behind the camera, as in landing.ts. */
const CAMERA_PLANE_W = 1e-6

/**
 * The vertices of a flat card's rounded rectangle. `positions` and `uvs` are its plane's, which runs from corner
 * to corner, and `radii` and `size` are the content's, in CSS px.
 */
export function flatCardVertices(
  positions: ArrayLike<number>, uvs: ArrayLike<number>,
  [width, height]: readonly [number, number], radii: readonly [number, number, number, number],
): number[] {
  const end = uvs.length / 2 - 1
  // The plane can go on past the content, so its corners are not the content's.
  const along = (axis: 0 | 1) => {
    const from = uvs[axis] ?? 0
    const start = positions[axis] ?? 0
    const perUv = ((positions[end * 3 + axis] ?? 0) - start) / ((uvs[end * 2 + axis] ?? 0) - from)
    return (uv: number) => start + (uv - from) * perUv
  }
  const xAt = along(0)
  const yAt = along(1)
  const z = positions[2] ?? 0
  const vertices: number[] = []
  const add = (x: number, y: number) => vertices.push(xAt(x / width), yAt(1 - y / height), z)
  const corners = [[0, 0, Math.PI], [width, 0, 1.5 * Math.PI], [width, height, 0], [0, height, 0.5 * Math.PI]] as const
  corners.forEach(([x, y, from], i) => {
    const radius = Math.min(radii[i] ?? 0, width / 2, height / 2)
    if (radius <= 0) return add(x, y)
    const centerX = x === 0 ? radius : width - radius
    const centerY = y === 0 ? radius : height - radius
    for (let chord = 0; chord <= CORNER_CHORDS; chord++) {
      const angle = from + (chord / CORNER_CHORDS) * (Math.PI / 2)
      add(centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius)
    }
  })
  return vertices
}

/** The 8 corners of a box, for a mesh whose own vertices are not worth reading. */
export function boxVertices(min: readonly [number, number, number], max: readonly [number, number, number]): number[] {
  const vertices: number[] = []
  for (let i = 0; i < 8; i++) for (let axis = 0; axis < 3; axis++) vertices.push(((i >> axis) & 1 ? max : min)[axis] ?? 0)
  return vertices
}

/** Andrew's monotone chain. Every hull runs the same way round, so where two overlap the `nonzero` fill has no hole. */
function hullOf(points: Array<readonly [number, number]>): number[] {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const chain = (ordered: ReadonlyArray<readonly [number, number]>) => {
    const kept: Array<readonly [number, number]> = []
    for (const point of ordered) {
      for (;;) {
        const last = kept.at(-1)
        const before = kept.at(-2)
        if (!last || !before) break
        const turn = (last[0] - before[0]) * (point[1] - before[1]) - (last[1] - before[1]) * (point[0] - before[0])
        if (turn > 0) break
        kept.pop()
      }
      kept.push(point)
    }
    return kept.slice(0, -1)
  }
  return [...chain(points), ...chain([...points].reverse())].flat()
}

function boxOutline(vertices: ArrayLike<number>, clipOf: (x: number, y: number, z: number) => ClipCorner, { width, height }: CanvasBox): HitOutline | null {
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < vertices.length; i++) {
    const axis = i % 3
    const value = vertices[i] ?? 0
    min[axis] = Math.min(min[axis] ?? value, value)
    max[axis] = Math.max(max[axis] ?? value, value)
  }
  const box = boxVertices(min, max)
  const corners = Array.from({ length: 8 }, (_, i) => clipOf(box[i * 3] ?? 0, box[i * 3 + 1] ?? 0, box[i * 3 + 2] ?? 0))
  const cover = projectedCover(corners, width, height)
  if (!cover) return null
  const left = Math.max(cover.left, 0), top = Math.max(cover.top, 0), right = Math.min(cover.right, width), bottom = Math.min(cover.bottom, height)
  return left < right && top < bottom ? [left, top, right, top, right, bottom, left, bottom] : null
}

const EDGE = 1e-6
const isOffContent = (uv: number) => uv < -EDGE || uv > 1 + EDGE

/** The vertices that can be on the hull of many. One whose x is NaN does not count. */
function extremesOf(xs: Float64Array, ys: Float64Array): number[] {
  let first = -1
  let last = -1
  xs.forEach((x, i) => {
    if (Number.isNaN(x)) return
    if (first < 0 || x < (xs[first] ?? 0)) first = i
    if (last < 0 || x > (xs[last] ?? 0)) last = i
  })
  if (first < 0) return []
  const left = xs[first] ?? 0
  const perPixel = COLUMNS / Math.max((xs[last] ?? 0) - left, EDGE)
  const highest = new Int32Array(COLUMNS).fill(-1)
  const lowest = new Int32Array(COLUMNS).fill(-1)
  xs.forEach((x, i) => {
    if (Number.isNaN(x)) return
    const y = ys[i] ?? 0
    const column = Math.min(COLUMNS - 1, Math.floor((x - left) * perPixel))
    const high = highest[column] ?? -1
    const low = lowest[column] ?? -1
    if (high < 0 || y < (ys[high] ?? 0)) highest[column] = i
    if (low < 0 || y > (ys[low] ?? 0)) lowest[column] = i
  })
  return [first, last, ...highest, ...lowest].filter((i) => i >= 0)
}

/**
 * The outline of `vertices` (x, y, z) through the column-major `clipFromMesh`, or null when none of it is in front
 * of the camera. A vertex whose uv is off the content, such as one of a plane's apron, does not count.
 */
export function projectedOutline(vertices: ArrayLike<number>, clipFromMesh: ArrayLike<number>, box: CanvasBox, uvs?: ArrayLike<number>): HitOutline | null {
  const m = (at: number) => clipFromMesh[at] ?? 0
  const m0 = m(0), m1 = m(1), m3 = m(3), m4 = m(4), m5 = m(5), m7 = m(7), m8 = m(8), m9 = m(9), m11 = m(11), m12 = m(12), m13 = m(13), m15 = m(15)
  const count = Math.floor(vertices.length / 3)
  const xs = new Float64Array(count).fill(NaN)
  const ys = new Float64Array(count)
  let drawn = 0
  let behind = 0
  for (let i = 0; i < count; i++) {
    if (uvs && (isOffContent(uvs[i * 2] ?? 0) || isOffContent(uvs[i * 2 + 1] ?? 0))) continue
    const x = vertices[i * 3] ?? 0, y = vertices[i * 3 + 1] ?? 0, z = vertices[i * 3 + 2] ?? 0
    const w = m3 * x + m7 * y + m11 * z + m15
    if (w < CAMERA_PLANE_W) {
      behind++
      continue
    }
    drawn++
    xs[i] = ((m0 * x + m4 * y + m8 * z + m12) / w + 1) * 0.5 * box.width
    ys[i] = (1 - (m1 * x + m5 * y + m9 * z + m13) / w) * 0.5 * box.height
  }
  if (drawn === 0) return null
  if (behind > 0) {
    return boxOutline(vertices, (x, y, z) => [m0 * x + m4 * y + m8 * z + m12, m1 * x + m5 * y + m9 * z + m13, m3 * x + m7 * y + m11 * z + m15], box)
  }
  const indexes = count > COLUMNS * 2 ? extremesOf(xs, ys) : Array.from(xs.keys()).filter((i) => !Number.isNaN(xs[i]))
  return hullOf(indexes.map((i) => [xs[i] ?? 0, ys[i] ?? 0] as const))
}

const lastOutlines = new WeakMap<WeakKey, { readonly key: readonly unknown[]; readonly outline: HitOutline | null }>()

/**
 * What `make` gave for `owner` last time, while every value in `key` stays the same. NaN in the key is never the
 * same, for vertices that carry no version. The gates ask after each frame they draw, and most cards stand still.
 */
export function outlineFor(owner: WeakKey, key: readonly unknown[], make: () => HitOutline | null): HitOutline | null {
  const last = lastOutlines.get(owner)
  if (last && last.key.length === key.length && last.key.every((value, i) => value === key[i])) return last.outline
  const outline = make()
  lastOutlines.set(owner, { key, outline })
  return outline
}

const segments = new WeakMap<HitOutline, string>()

function segmentOf(outline: HitOutline): string {
  const written = segments.get(outline)
  if (written !== undefined) return written
  let segment = ''
  for (let i = 0; i < outline.length; i += 2) segment += `${i === 0 ? 'M' : 'L'}${(outline[i] ?? 0).toFixed(1)} ${(outline[i + 1] ?? 0).toFixed(1)}`
  segment += 'Z'
  segments.set(outline, segment)
  return segment
}

function holds(outline: HitOutline, x: number, y: number): boolean {
  const count = outline.length / 2
  if (count < 3) return false
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count
    const ax = outline[i * 2] ?? 0, ay = outline[i * 2 + 1] ?? 0
    const bx = outline[next * 2] ?? 0, by = outline[next * 2 + 1] ?? 0
    if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) < 0) return false
  }
  return true
}

/** The CSS `path()` around `outlines`, or null when (x, y) is in none of them, so no path can be trusted there. */
export function hitPath(outlines: readonly HitOutline[], x: number, y: number): string | null {
  if (!outlines.some((outline) => holds(outline, x, y))) return null
  return `path("${outlines.map(segmentOf).join('')}")`
}