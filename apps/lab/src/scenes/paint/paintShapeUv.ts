// Paint shape UV & hit-test — SVG paths, inverse mesh projection, and point-in-shape.

import { cameraDistance } from '@petepetrash/munari/gpu'
import {
  inverseOnDisc,
  inverseOnRoundCorners,
  buildShapeDeform,
  clamp,
  isStarConvex,
  smoothStep,
  polygonVerticesFor,
  rayPolygonDistance,
  shapeKernelCenter,
  shapeUsesDeform,
  type ShapeViewContext,
} from './paintShapeLaw'
import { DEFAULT_SHAPE_RADIUS, type PaintShape, type Point2D, type ShapeKind } from './paintTypes'

export function shapeSvgPath(
  kind: ShapeKind,
  width: number,
  height: number,
  custom?: readonly Point2D[],
): string {
  const w = Math.max(1, width)
  const h = Math.max(1, height)
  if (kind === 'rectangle') {
    return `M 0 0 L ${w} 0 L ${w} ${h} L 0 ${h} Z`
  }
  if (kind === 'rounded-rect') {
    const r = clamp(DEFAULT_SHAPE_RADIUS, 2, Math.min(w, h) * 0.35)
    return [
      `M ${r} 0`,
      `L ${w - r} 0`,
      `Q ${w} 0 ${w} ${r}`,
      `L ${w} ${h - r}`,
      `Q ${w} ${h} ${w - r} ${h}`,
      `L ${r} ${h}`,
      `Q 0 ${h} 0 ${h - r}`,
      `L 0 ${r}`,
      `Q 0 0 ${r} 0`,
      'Z',
    ].join(' ')
  }
  if (kind === 'ellipse') {
    const rx = w * 0.5
    const ry = h * 0.5
    return `M ${rx} 0 A ${rx} ${ry} 0 1 0 ${rx} ${h} A ${rx} ${ry} 0 1 0 ${rx} 0 Z`
  }
  const verts = polygonVerticesFor(kind, custom)
  if (verts.length < 3) return ''
  return verts.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${(pt.x * w).toFixed(2)} ${(pt.y * h).toFixed(2)}`).join(' ') + ' Z'
}

/** Ray-casting point-in-polygon test in normalized `[0..1]` space. */
export function pointInPolygon(px: number, py: number, vertices: readonly Point2D[]): boolean {
  let inside = false
  const n = vertices.length
  for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
    const vi = vertices[i]!
    const vj = vertices[j]!
    const dy = vj.y - vi.y
    const safeDy = Math.abs(dy) < 1e-8 ? (dy < 0 ? -1e-8 : 1e-8) : dy
    const intersects = (vi.y > py) !== (vj.y > py)
      && px < ((vj.x - vi.x) * (py - vi.y)) / safeDy + vi.x
    if (intersects) inside = !inside
  }
  return inside
}

/** Accurate local-box coordinates of `(docX, docY)` after optional perspective unprojection for elevation `z`. */
export function unprojectDocPointForShape(
  shape: PaintShape,
  docX: number,
  docY: number,
  view?: ShapeViewContext,
): Point2D {
  if (!view || view.docHeight <= 0 || view.zoom <= 0) return { x: docX, y: docY }
  const camZ = cameraDistance(view.docHeight * view.zoom, view.fovDeg)
  const midX = view.docWidth * 0.5
  const midY = view.docHeight * 0.5
  const zScale = Math.max(0.75, view.zoom * 0.85)
  const unprojectAt = (zWorld: number): Point2D => {
    const k = Math.max(0.25, (camZ - zWorld) / camZ)
    return {
      x: midX + (docX - midX) * k,
      y: midY + (docY - midY) * k,
    }
  }
  const baseZ = shape.elevation * zScale
  const p0 = unprojectAt(baseZ)
  if (shape.profile === 'flat' || shape.fillMode === 'outline') return p0
  // One refinement pass using the shape's local sculpted height so strokes land right on raised domes.
  const deform = buildShapeDeform(shape, shape.width * view.zoom, shape.height * view.zoom, view.zoom)
  if (!deform) return p0
  const local = docPointToLocal(shape, p0.x, p0.y)
  if (local.x < 0 || local.y < 0 || local.x > shape.width || local.y > shape.height) return p0
  const pt = deform(local.x * view.zoom, local.y * view.zoom, 0)
  return unprojectAt(baseZ + (pt.z ?? 0))
}

function docPointToLocal(shape: PaintShape, docX: number, docY: number): Point2D {
  const cx = shape.x + shape.width * 0.5
  const cy = shape.y + shape.height * 0.5
  const dx = docX - cx
  const dy = docY - cy
  const cos = Math.cos(-shape.rotation)
  const sin = Math.sin(-shape.rotation)
  return {
    x: dx * cos - dy * sin + shape.width * 0.5,
    y: dx * sin + dy * cos + shape.height * 0.5,
  }
}

function roundedRectSurfaceUv(lx: number, ly: number, w: number, h: number, deformed: boolean): Point2D | null {
  const r = clamp(DEFAULT_SHAPE_RADIUS, 2, Math.min(w, h) * 0.35)
  const inside = lx >= r && lx <= w - r
    || ly >= r && ly <= h - r
    || Math.hypot(lx < r ? r - lx : lx - (w - r), ly < r ? r - ly : ly - (h - r)) <= r
  if (!inside) return null
  if (!deformed) return { x: lx / w, y: ly / h }
  const [gx, gy] = inverseOnRoundCorners(lx, ly, w, h, r)
  return { x: clamp(gx / w, 0, 1), y: clamp(gy / h, 0, 1) }
}

function polygonSurfaceUv(shape: PaintShape, lx: number, ly: number, w: number, h: number, deformed: boolean): Point2D | null {
  const verts = polygonVerticesFor(shape.kind, shape.polygonPoints)
  if (!deformed) {
    return pointInPolygon(lx / w, ly / h, verts) ? { x: lx / w, y: ly / h } : null
  }
  const center = shapeKernelCenter(shape.kind, verts)
  const dx = lx / w - center.x
  const dy = ly / h - center.y
  const dist = Math.hypot(dx, dy)
  if (dist < 1e-5) return { x: 0.5, y: 0.5 }
  const tx = dx / dist
  const ty = dy / dist
  const maxDist = rayPolygonDistance(center.x, center.y, tx, ty, verts)
  if (dist > maxDist) return null
  const out = clamp(dist / Math.max(1e-5, maxDist), 0, 1)
  const [ax, ay] = inverseOnDisc(tx * out, ty * out)
  return { x: clamp((ax + 1) * 0.5, 0, 1), y: clamp((ay + 1) * 0.5, 0, 1) }
}

/**
 * Maps a document-space point onto the shape's retained texture UV `[0..1]²`,
 * inverting perspective elevation parallax, rotation, and 3D mesh deformation.
 * Returns `null` if the point lies outside the shape's silhouette.
 */
export function docToShapeSurfaceUv(
  shape: PaintShape,
  docX: number,
  docY: number,
  view?: ShapeViewContext,
): Point2D | null {
  const w = Math.max(1, shape.width)
  const h = Math.max(1, shape.height)
  const docPt = unprojectDocPointForShape(shape, docX, docY, view)
  const { x: lx, y: ly } = docPointToLocal(shape, docPt.x, docPt.y)
  if (lx < 0 || ly < 0 || lx > w || ly > h) return null

  const deformed = shapeUsesDeform(shape)
  if (shape.kind === 'rectangle') return { x: lx / w, y: ly / h }
  if (shape.kind === 'rounded-rect') return roundedRectSurfaceUv(lx, ly, w, h, deformed)
  if (shape.kind === 'ellipse') {
    const nx = (2 * lx) / w - 1
    const ny = (2 * ly) / h - 1
    if (nx * nx + ny * ny > 1) return null
    if (!deformed) return { x: lx / w, y: ly / h }
    const [ax, ay] = inverseOnDisc(nx, ny)
    return { x: clamp((ax + 1) * 0.5, 0, 1), y: clamp((ay + 1) * 0.5, 0, 1) }
  }
  return polygonSurfaceUv(shape, lx, ly, w, h, deformed)
}

/** Accurate point-in-shape hit test in document px, accounting for rotation and optional perspective elevation. */
export function hitTestShape(shape: PaintShape, docX: number, docY: number, view?: ShapeViewContext): boolean {
  return docToShapeSurfaceUv(shape, docX, docY, view) !== null
}

export function shapeKindSupportsPolygonFallback(shape: Pick<PaintShape, 'kind' | 'polygonPoints'>): boolean {
  if (shape.kind !== 'polygon') return false
  return !isStarConvex(polygonVerticesFor('polygon', shape.polygonPoints))
}

export function smoothStepBounds(from: number, to: number, val: number): number {
  return smoothStep(from, to, val)
}
