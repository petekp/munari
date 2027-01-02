// Paint shape law — pure 3D deformation meshes, ray-polygon intersections,
// star-convexity guards, SVG path outlines, and rotated hit-testing for every
// Munari MS Paint shape.
//
// The law: every shape stays inside its `[0..w] × [0..h]` box in content px
// and returns finite coordinates even down to tiny (8×8 px) sizes. Star-convex
// polygons (triangle, diamond, pentagon, hexagon, star, arrow, heart, and
// convex/star user polygons) deform radially so their silhouettes and PBR
// bevels follow their exact edges; strongly concave or self-intersecting user
// polygons fall back cleanly to an SVG contour without folding inside-out.
//
// Ownership: this module owns pure geometry only (zero React, zero DOM, zero
// GPU state). `PaintStage.tsx` feeds these functions to `ctx.deform` and SVG.

import type { SurfaceDeformPoint } from '@petepetrash/munari/gpu'
import { DEFAULT_SHAPE_RADIUS, type PaintShape, type Point2D, type ShapeKind, type ShapeProfile } from './paintTypes'

export interface ShapeViewContext {
  readonly docWidth: number
  readonly docHeight: number
  readonly zoom: number
  readonly fovDeg: number
}

const QUARTER_TURN = Math.PI / 2

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

export function smoothStep(from: number, to: number, value: number): number {
  if (Math.abs(to - from) < 1e-6) return value >= to ? 1 : 0
  const t = clamp((value - from) / (to - from), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Deterministic lattice hash for crumpled-foil facets. */
function hash2(ix: number, iy: number): number {
  const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123
  return s - Math.floor(s)
}

function crumpleHeight(u: number, v: number): number {
  const gx = u * 6
  const gy = v * 6
  const ix = Math.floor(gx)
  const iy = Math.floor(gy)
  const fx = gx - ix
  const fy = gy - iy
  const a = hash2(ix, iy)
  const b = hash2(ix + 1, iy)
  const c = hash2(ix, iy + 1)
  const d = hash2(ix + 1, iy + 1)
  const tri = fx + fy < 1
    ? a + (b - a) * fx + (c - a) * fy
    : d + (c - d) * (1 - fx) + (b - d) * (1 - fy)
  return tri * 2 - 1
}

/** Maps a square point in `[-1..1]` onto the unit disc `(dirX, dirY, radius)`. */
function onDisc(across: number, down: number): readonly [number, number, number] {
  const x = across * Math.sqrt(Math.max(0, 1 - (down * down) / 2))
  const y = down * Math.sqrt(Math.max(0, 1 - (across * across) / 2))
  const out = Math.min(1, Math.hypot(x, y))
  return out < 1e-6 ? [0, 0, 0] : [x / out, y / out, out]
}

/** Exact closed-form inverse of `onDisc`: maps a unit-disc point `(x, y)` back to square `[-1..1]²`. */
export function inverseOnDisc(x: number, y: number): readonly [number, number] {
  const r2 = x * x + y * y
  const cx = r2 > 1 ? x / Math.sqrt(r2) : x
  const cy = r2 > 1 ? y / Math.sqrt(r2) : y
  const s2 = Math.SQRT2
  const x2 = cx * cx
  const y2 = cy * cy
  const u = 0.5 * Math.sqrt(Math.max(0, 2 + x2 - y2 + 2 * s2 * cx))
    - 0.5 * Math.sqrt(Math.max(0, 2 + x2 - y2 - 2 * s2 * cx))
  const v = 0.5 * Math.sqrt(Math.max(0, 2 - x2 + y2 + 2 * s2 * cy))
    - 0.5 * Math.sqrt(Math.max(0, 2 - x2 + y2 - 2 * s2 * cy))
  return [clamp(u, -1, 1), clamp(v, -1, 1)]
}

/** Exact inverse of `onRoundCorners`: maps a rounded-corner point back to the square grid. */
export function inverseOnRoundCorners(x: number, y: number, w: number, h: number, r: number): readonly [number, number] {
  if (r <= 0.5) return [x, y]
  const safeR = Math.min(r, w * 0.45, h * 0.45)
  const fx = x - w * 0.5
  const fy = y - h * 0.5
  const innerX = w * 0.5 - safeR
  const innerY = h * 0.5 - safeR
  const overX = (Math.abs(fx) - innerX) / safeR
  const overY = (Math.abs(fy) - innerY) / safeR
  if (overX <= 0 || overY <= 0) return [x, y]
  const [ux, uy] = inverseOnDisc(overX, overY)
  return [
    w * 0.5 + Math.sign(fx) * (innerX + safeR * ux),
    h * 0.5 + Math.sign(fy) * (innerY + safeR * uy),
  ]
}

/** Maps a box point onto rounded corners so mesh borders follow the arc cleanly. */
function onRoundCorners(x: number, y: number, w: number, h: number, r: number): readonly [number, number] {
  if (r <= 0.5) return [x, y]
  const safeR = Math.min(r, w * 0.45, h * 0.45)
  const fx = x - w * 0.5
  const fy = y - h * 0.5
  const overX = (Math.abs(fx) - (w * 0.5 - safeR)) / safeR
  const overY = (Math.abs(fy) - (h * 0.5 - safeR)) / safeR
  if (overX <= 0 || overY <= 0) return [x, y]
  const outX = w * 0.5 - safeR + safeR * overX * Math.sqrt(Math.max(0, 1 - (overY * overY) / 2))
  const outY = h * 0.5 - safeR + safeR * overY * Math.sqrt(Math.max(0, 1 - (overX * overX) / 2))
  return [w * 0.5 + Math.sign(fx) * outX, h * 0.5 + Math.sign(fy) * outY]
}

/** Signed distance inside a rounded rectangle (0 on edge/outside). */
function depthInsideRounded(x: number, y: number, w: number, h: number, r: number): number {
  const safeR = clamp(r, 0, Math.min(w, h) * 0.45)
  const overX = Math.abs(x - w * 0.5) - (w * 0.5 - safeR)
  const overY = Math.abs(y - h * 0.5) - (h * 0.5 - safeR)
  const outside = Math.hypot(Math.max(0, overX), Math.max(0, overY)) + Math.min(0, Math.max(overX, overY))
  return Math.max(0, safeR - outside)
}

function roundedSide(depth: number, band: number): number {
  if (band <= 1e-4) return depth > 0 ? 1 : 0
  return Math.sqrt(Math.max(0, 1 - Math.max(0, 1 - depth / band) ** 2))
}

function regularPolygon(sides: number, startAngle = -QUARTER_TURN): readonly Point2D[] {
  return Array.from({ length: sides }, (_, i) => {
    const a = startAngle + (i * Math.PI * 2) / sides
    return { x: 0.5 + 0.49 * Math.cos(a), y: 0.5 + 0.49 * Math.sin(a) }
  })
}

function starPolygon(points = 5, innerRatio = 0.43): readonly Point2D[] {
  return Array.from({ length: points * 2 }, (_, i) => {
    const a = -QUARTER_TURN + (i * Math.PI) / points
    const r = i % 2 === 0 ? 0.49 : 0.49 * innerRatio
    return { x: 0.5 + r * Math.cos(a), y: 0.5 + r * Math.sin(a) }
  })
}

function heartPolygon(samples = 24): readonly Point2D[] {
  return Array.from({ length: samples }, (_, i) => {
    const t = (i / samples) * Math.PI * 2
    const hx = 16 * Math.sin(t) ** 3
    const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))
    return { x: 0.5 + hx / 34, y: 0.46 + hy / 32 }
  })
}

const ARROW_VERTICES: readonly Point2D[] = [
  { x: 0.02, y: 0.30 },
  { x: 0.56, y: 0.30 },
  { x: 0.56, y: 0.06 },
  { x: 0.98, y: 0.50 },
  { x: 0.56, y: 0.94 },
  { x: 0.56, y: 0.70 },
  { x: 0.02, y: 0.70 },
]

const TRIANGLE_VERTICES: readonly Point2D[] = [
  { x: 0.50, y: 0.04 },
  { x: 0.97, y: 0.96 },
  { x: 0.03, y: 0.96 },
]

const DIAMOND_VERTICES: readonly Point2D[] = [
  { x: 0.50, y: 0.02 },
  { x: 0.98, y: 0.50 },
  { x: 0.50, y: 0.98 },
  { x: 0.02, y: 0.50 },
]

const PENTAGON_VERTICES = regularPolygon(5)
const HEXAGON_VERTICES = regularPolygon(6)
const STAR_VERTICES = starPolygon(5, 0.44)
const HEART_VERTICES = heartPolygon(28)

/** Normalized `[0..1]` contour vertices for any polygonal `ShapeKind`. */
export function polygonVerticesFor(kind: ShapeKind, custom?: readonly Point2D[]): readonly Point2D[] {
  switch (kind) {
    case 'triangle':
      return TRIANGLE_VERTICES
    case 'diamond':
      return DIAMOND_VERTICES
    case 'pentagon':
      return PENTAGON_VERTICES
    case 'hexagon':
      return HEXAGON_VERTICES
    case 'star':
      return STAR_VERTICES
    case 'arrow':
      return ARROW_VERTICES
    case 'heart':
      return HEART_VERTICES
    case 'polygon':
      return custom && custom.length >= 3 ? custom : TRIANGLE_VERTICES
    default:
      return []
  }
}

export function polygonCentroid(vertices: readonly Point2D[]): Point2D {
  if (vertices.length === 0) return { x: 0.5, y: 0.5 }
  let sx = 0
  let sy = 0
  for (const v of vertices) {
    sx += v.x
    sy += v.y
  }
  return { x: sx / vertices.length, y: sy / vertices.length }
}

/** Kernel center for radial mesh generation (strictly inside the polygon's star kernel). */
export function shapeKernelCenter(kind: ShapeKind, vertices: readonly Point2D[]): Point2D {
  if (kind === 'arrow') return { x: 0.60, y: 0.50 }
  return polygonCentroid(vertices)
}

/** Distance from `(cx, cy)` along unit ray `(dx, dy)` to the nearest polygon edge. */
export function rayPolygonDistance(cx: number, cy: number, dx: number, dy: number, vertices: readonly Point2D[]): number {
  let minT = Infinity
  const n = vertices.length
  for (let i = 0; i < n; i += 1) {
    const a = vertices[i]!
    const b = vertices[(i + 1) % n]!
    const sx = b.x - a.x
    const sy = b.y - a.y
    const denom = dx * sy - dy * sx
    if (Math.abs(denom) < 1e-8) continue
    const qx = a.x - cx
    const qy = a.y - cy
    const t = (qx * sy - qy * sx) / denom
    const u = (qx * dy - qy * dx) / denom
    if (t >= 0 && u >= -1e-4 && u <= 1 + 1e-4 && t < minT) {
      minT = t
    }
  }
  return Number.isFinite(minT) ? minT : 0.48
}

function segmentsCross(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const cross = (p: Point2D, q: Point2D, r: Point2D) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  const d1 = cross(a, b, c)
  const d2 = cross(a, b, d)
  const d3 = cross(c, d, a)
  const d4 = cross(c, d, b)
  return ((d1 > 1e-6 && d2 < -1e-6) || (d1 < -1e-6 && d2 > 1e-6))
    && ((d3 > 1e-6 && d4 < -1e-6) || (d3 < -1e-6 && d4 > 1e-6))
}

/**
 * Checks whether the polygon has a clear line of sight from its centroid to
 * every vertex and no self-intersecting edges. Only star-convex polygons use
 * the radial 3D deformation mesh so strongly concave drawings never fold.
 */
export function isStarConvex(vertices: readonly Point2D[], center: Point2D = polygonCentroid(vertices)): boolean {
  const n = vertices.length
  if (n < 3) return false

  // Reject self-intersecting contours.
  for (let i = 0; i < n; i += 1) {
    const a1 = vertices[i]!
    const a2 = vertices[(i + 1) % n]!
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue
      if (segmentsCross(a1, a2, vertices[j]!, vertices[(j + 1) % n]!)) return false
    }
  }

  // Ensure monotonic angular winding around the centroid (all cross products share sign).
  let signSum = 0
  for (let i = 0; i < n; i += 1) {
    const a = vertices[i]!
    const b = vertices[(i + 1) % n]!
    const cross = (a.x - center.x) * (b.y - center.y) - (a.y - center.y) * (b.x - center.x)
    if (cross < -1e-6 && signSum > 0) return false
    if (cross > 1e-6 && signSum < 0) return false
    if (Math.abs(cross) > 1e-6) signSum = Math.sign(cross)
  }
  return signSum !== 0
}

export function isBoxShapeKind(kind: ShapeKind): boolean {
  return kind === 'rectangle' || kind === 'rounded-rect'
}

/** Whether this shape uses a deformed 3D vertex mesh (vs flat CSS-rounded plane). */
export function shapeUsesDeform(shape: Pick<PaintShape, 'kind' | 'profile' | 'polygonPoints' | 'fillMode'>): boolean {
  if (shape.fillMode === 'outline') return false
  if (shape.kind === 'polygon') {
    const verts = polygonVerticesFor('polygon', shape.polygonPoints)
    return isStarConvex(verts)
  }
  if (!isBoxShapeKind(shape.kind) && shape.kind !== 'ellipse') return true
  return shape.profile !== 'flat'
}

/** Returns CSS border radius string for a shape at rendered pixel size. */
export function shapeCssBorderRadius(kind: ShapeKind, widthPx: number, heightPx: number, zoom = 1): string {
  const minDim = Math.max(2, Math.min(widthPx, heightPx))
  if (kind === 'ellipse') return '50%'
  if (kind === 'rounded-rect') {
    return `${Math.round(clamp(DEFAULT_SHAPE_RADIUS * zoom, 2, minDim * 0.35))}px`
  }
  return '0px'
}

/** Returns mesh subdivision `[cols, rows]` appropriate for shape geometry & interaction state. */
export function shapeMeshSegments(
  shape: Pick<PaintShape, 'kind' | 'profile' | 'polygonPoints' | 'fillMode'>,
  interactive: boolean,
): readonly [number, number] {
  if (!shapeUsesDeform(shape)) return [1, 1]
  if (interactive) return [24, 24]
  if (shape.profile === 'crumpled') return [40, 40]
  return [44, 44]
}

function heightAtProfile(profile: ShapeProfile, normInside: number, thickness: number, u: number, v: number): number {
  const t = clamp(normInside, 0, 1)
  switch (profile) {
    case 'flat':
      return 0
    case 'slab': {
      // Flat top plateau with a quarter-round beveled rim.
      const edge = roundedSide(t, 0.28)
      return thickness * edge
    }
    case 'pillow': {
      // Smooth dome profile rising all the way to the center.
      return thickness * Math.pow(Math.max(0, Math.sin(t * QUARTER_TURN)), 0.72)
    }
    case 'dish': {
      // Rolled lip that sweeps inward to a shallow bowl center.
      const lip = roundedSide(t, 0.16)
      const hollow = 0.28 + 0.72 * (1 - t) * (1 - t)
      return thickness * lip * hollow
    }
    case 'crumpled': {
      const edge = roundedSide(t, 0.16)
      const facet = crumpleHeight(u, v) * 0.34
      return Math.max(0, thickness * edge * (0.68 + facet))
    }
  }
}

/**
 * Builds the `ctx.deform` vertex callback for one `PaintShape`, or `null` when
 * a flat box/ellipse should remain an undeformed plane. Guaranteed finite for
 * all positive dimensions.
 */
export function buildShapeDeform(
  shape: Pick<PaintShape, 'kind' | 'profile' | 'thickness' | 'polygonPoints' | 'fillMode'>,
  widthPx: number,
  heightPx: number,
  zoom = 1,
): ((x: number, y: number, index: number) => SurfaceDeformPoint) | null {
  if (!shapeUsesDeform(shape)) return null
  const w = Math.max(4, widthPx)
  const h = Math.max(4, heightPx)
  const minDim = Math.min(w, h)
  const maxThick = clamp(shape.thickness * zoom, 1, minDim * 0.44)
  const profile = shape.profile

  if (shape.kind === 'rectangle' || shape.kind === 'rounded-rect') {
    const corner = shape.kind === 'rounded-rect' ? clamp(DEFAULT_SHAPE_RADIUS * zoom, 2, minDim * 0.35) : 2
    const band = clamp(Math.min(maxThick * 0.9, minDim * 0.32), 2, minDim * 0.45)
    return (atX, atY) => {
      const [x, y] = shape.kind === 'rounded-rect'
        ? onRoundCorners(atX, atY, w, h, corner)
        : [atX, atY]
      if (profile === 'pillow') {
        // Smooth C∞ product dome over pre-rounded coordinates: 0 on perimeter, 1 at center, zero diagonal creases.
        const dome = Math.sin((atX / w) * Math.PI) * Math.sin((atY / h) * Math.PI)
        return { x, y, z: maxThick * Math.pow(Math.max(0, dome), 0.55) }
      }
      const depth = depthInsideRounded(x, y, w, h, corner)
      const normInside = clamp(depth / band, 0, 1)
      const z = heightAtProfile(profile, normInside, maxThick, x / w, y / h)
      return { x, y, z }
    }
  }

  if (shape.kind === 'ellipse') {
    return (atX, atY) => {
      const [tx, ty, out] = onDisc((2 * atX) / w - 1, (2 * atY) / h - 1)
      const x = w * 0.5 * (1 + tx * out)
      const y = h * 0.5 * (1 + ty * out)
      const normInside = clamp(1 - out, 0, 1)
      const z = heightAtProfile(profile, normInside, maxThick, x / w, y / h)
      return { x, y, z }
    }
  }

  const verts = polygonVerticesFor(shape.kind, shape.polygonPoints)
  const center = shapeKernelCenter(shape.kind, verts)
  const useFlatZ = profile === 'flat'

  return (atX, atY) => {
    const [tx, ty, out] = onDisc((2 * atX) / w - 1, (2 * atY) / h - 1)
    if (out < 1e-6) {
      return {
        x: center.x * w,
        y: center.y * h,
        z: useFlatZ ? 0 : heightAtProfile(profile, 1, maxThick, center.x, center.y),
      }
    }
    const maxDist = rayPolygonDistance(center.x, center.y, tx, ty, verts)
    const u = clamp(center.x + tx * maxDist * out, 0, 1)
    const v = clamp(center.y + ty * maxDist * out, 0, 1)
    const normInside = clamp(1 - out, 0, 1)
    const z = useFlatZ ? 0 : heightAtProfile(profile, normInside, maxThick, u, v)
    return { x: u * w, y: v * h, z }
  }
}

/** SVG path data (`d`) for outline-only mode, fallback display, and canvas flattening. */

export { docToShapeSurfaceUv, hitTestShape, pointInPolygon, shapeKindSupportsPolygonFallback, shapeSvgPath, smoothStepBounds, unprojectDocPointForShape } from './paintShapeUv'
