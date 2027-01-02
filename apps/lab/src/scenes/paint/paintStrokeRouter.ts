// Paint stroke router — routes continuous Pencil, Brush, Airbrush, Line,
// Curve, and Eraser strokes seamlessly across elevated 3D Munari shapes and
// the 2D raster backdrop canvas beneath them.
//
// The law: each segment subdivides into ~2px doc steps. Steps hitting a 3D
// shape map through perspective-aware `docToShapeSurfaceUv` and paint into
// that shape's material-reactive `InkBuffer` (skipping the backdrop below);
// steps over bare canvas draw directly on the 2D `ImageData`.
//
// Ownership: `paintSurfaceInk.ts` owns ink physics; `paintShapeLaw.ts` owns
// inverse UV math; `PaintStage.tsx` owns the rAF flush and canvas uploads.

import {
  drawBresenhamLine,
  eraseLine,
  sprayAirbrush,
  stampBrushLine,
} from './paintRaster'
import { docToShapeSurfaceUv, type ShapeViewContext } from './paintShapeLaw'
import {
  applySurfaceBrushSegment,
  applySurfaceEraserSegment,
  applySurfaceLineSegment,
  applySurfacePencilSegment,
  applySurfaceSpray,
  createInkBuffer,
  type InkBuffer,
} from './paintSurfaceInk'
import type { BrushHeadId, PaintShape, Point2D, ShapeInkSnapshot, ToolId } from './paintTypes'

export interface ShapeInkEntry {
  readonly buffer: InkBuffer
  version: number
}

export interface SurfaceHit {
  readonly shape: PaintShape
  readonly uv: Point2D
}

export function findTopSurfaceHit(
  pt: Point2D,
  shapes: readonly PaintShape[],
  view: ShapeViewContext,
): SurfaceHit | null {
  for (let i = shapes.length - 1; i >= 0; i -= 1) {
    const shape = shapes[i]!
    if (shape.fillMode === 'outline') continue
    const uv = docToShapeSurfaceUv(shape, pt.x, pt.y, view)
    if (uv) return { shape, uv }
  }
  return null
}

export function ensureInkEntry(store: Map<string, ShapeInkEntry>, shape: PaintShape): ShapeInkEntry {
  const existing = store.get(shape.id)
  if (existing) return existing
  const created: ShapeInkEntry = {
    buffer: createInkBuffer(shape.width, shape.height),
    version: 0,
  }
  store.set(shape.id, created)
  return created
}

export function snapshotInkStore(store: Map<string, ShapeInkEntry>): readonly ShapeInkSnapshot[] {
  const out: ShapeInkSnapshot[] = []
  for (const [shapeId, entry] of store) {
    if (entry.version === 0) continue
    out.push({
      shapeId,
      width: entry.buffer.width,
      height: entry.buffer.height,
      pixels: new Uint8ClampedArray(entry.buffer.pixels),
    })
  }
  return out
}

export function restoreInkStore(
  store: Map<string, ShapeInkEntry>,
  snapshots: readonly ShapeInkSnapshot[],
): void {
  const nextIds = new Set(snapshots.map((s) => s.shapeId))
  for (const id of [...store.keys()]) {
    if (!nextIds.has(id)) store.delete(id)
  }
  for (const snap of snapshots) {
    const existing = store.get(snap.shapeId)
    const nextBuf: InkBuffer = {
      width: snap.width,
      height: snap.height,
      pixels: new Uint8ClampedArray(snap.pixels),
      dripMap: new Float32Array(snap.width * snap.height),
    }
    store.set(snap.shapeId, {
      buffer: nextBuf,
      version: (existing?.version ?? 0) + 1,
    })
  }
}

export function cloneInkEntry(
  store: Map<string, ShapeInkEntry>,
  fromId: string,
  toId: string,
): boolean {
  const src = store.get(fromId)
  if (!src || src.version === 0) return false
  store.set(toId, {
    buffer: {
      width: src.buffer.width,
      height: src.buffer.height,
      pixels: new Uint8ClampedArray(src.buffer.pixels),
      dripMap: new Float32Array(src.buffer.dripMap),
    },
    version: 1,
  })
  return true
}

export function inkEntryToCanvas(entry: ShapeInkEntry | undefined): HTMLCanvasElement | null {
  if (!entry || entry.version === 0) return null
  const c = document.createElement('canvas')
  c.width = entry.buffer.width
  c.height = entry.buffer.height
  const ctx = c.getContext('2d')
  if (!ctx) return null
  const img = ctx.createImageData(entry.buffer.width, entry.buffer.height)
  img.data.set(entry.buffer.pixels)
  ctx.putImageData(img, 0, 0)
  return c
}

export interface RouteStrokeParams {
  readonly tool: ToolId
  readonly from: Point2D
  readonly to: Point2D
  readonly activeColor: string
  readonly bgColor: string
  readonly fgColor: string
  readonly isSecondary: boolean
  readonly brushHead: BrushHeadId
  readonly eraserSize: number
  readonly airbrushSize: number
  readonly lineWidth: number
  readonly strokeSeed: number
  readonly drawOnShapes: boolean
  readonly shapes: readonly PaintShape[]
  readonly view: ShapeViewContext
  readonly rasterData: Uint8ClampedArray
  readonly rasterW: number
  readonly rasterH: number
  readonly inkStore: Map<string, ShapeInkEntry>
  readonly markShapeDirty: (shapeId: string) => void
  readonly markRasterDirty: () => void
}

function applyShapeToolStep(
  params: RouteStrokeParams,
  shape: PaintShape,
  uv0: Point2D,
  uv1: Point2D,
): void {
  const entry = ensureInkEntry(params.inkStore, shape)
  if (params.tool === 'pencil') {
    applySurfacePencilSegment(entry.buffer, shape, uv0, uv1, params.activeColor, params.strokeSeed)
  } else if (params.tool === 'brush') {
    applySurfaceBrushSegment(entry.buffer, shape, uv0, uv1, params.brushHead, params.activeColor)
  } else if (params.tool === 'eraser') {
    applySurfaceEraserSegment(entry.buffer, shape, uv0, uv1, params.eraserSize)
  } else if (params.tool === 'airbrush') {
    applySurfaceSpray(entry.buffer, shape, uv1, params.airbrushSize, params.activeColor)
  } else if (params.tool === 'line' || params.tool === 'curve') {
    applySurfaceLineSegment(entry.buffer, shape, uv0, uv1, params.activeColor, params.lineWidth)
  }
  params.markShapeDirty(shape.id)
}

function applyBackdropToolStep(
  params: RouteStrokeParams,
  from: Point2D,
  to: Point2D,
): void {
  if (params.tool === 'pencil') {
    drawBresenhamLine(params.rasterData, params.rasterW, params.rasterH, from.x, from.y, to.x, to.y, params.activeColor, 1)
  } else if (params.tool === 'brush') {
    stampBrushLine(params.rasterData, params.rasterW, params.rasterH, from.x, from.y, to.x, to.y, params.brushHead, params.activeColor)
  } else if (params.tool === 'eraser') {
    eraseLine(params.rasterData, params.rasterW, params.rasterH, from.x, from.y, to.x, to.y, params.eraserSize, params.bgColor, params.isSecondary ? params.fgColor : undefined)
  } else if (params.tool === 'airbrush') {
    sprayAirbrush(params.rasterData, params.rasterW, params.rasterH, to.x, to.y, params.airbrushSize, params.activeColor, Math.round(params.airbrushSize * 1.4))
  } else if (params.tool === 'line' || params.tool === 'curve') {
    drawBresenhamLine(params.rasterData, params.rasterW, params.rasterH, from.x, from.y, to.x, to.y, params.activeColor, params.lineWidth)
  }
  params.markRasterDirty()
}

/** Routes a single drag segment across elevated 3D shapes and the 2D backdrop canvas. */
export function routeCrossBoundarySegment(params: RouteStrokeParams): void {
  if (!params.drawOnShapes || (params.tool === 'eraser' && params.isSecondary)) {
    applyBackdropToolStep(params, params.from, params.to)
    return
  }
  const dist = Math.hypot(params.to.x - params.from.x, params.to.y - params.from.y)
  const stepSize = params.tool === 'airbrush' ? 4 : 2
  const steps = Math.max(1, Math.ceil(dist / stepSize))
  let prevHit: SurfaceHit | null = null
  let prevCanvasPt: Point2D | null = null

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    const pt = {
      x: params.from.x + (params.to.x - params.from.x) * t,
      y: params.from.y + (params.to.y - params.from.y) * t,
    }
    const hit = findTopSurfaceHit(pt, params.shapes, params.view)
    if (hit) {
      const uv0 = prevHit && prevHit.shape.id === hit.shape.id ? prevHit.uv : hit.uv
      applyShapeToolStep(params, hit.shape, uv0, hit.uv)
      prevHit = hit
      prevCanvasPt = null
    } else {
      applyBackdropToolStep(params, prevCanvasPt ?? pt, pt)
      prevCanvasPt = pt
      prevHit = null
    }
  }
}

/** Routes a cubic Bézier curve across elevated 3D shapes and the 2D backdrop canvas. */
export function routeCrossBoundaryCurve(
  params: Omit<RouteStrokeParams, 'from' | 'to'>,
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
): void {
  const approxLen = Math.hypot(p1.x - p0.x, p1.y - p0.y)
    + Math.hypot(p2.x - p1.x, p2.y - p1.y)
    + Math.hypot(p3.x - p2.x, p3.y - p2.y)
  const steps = Math.max(20, Math.min(240, Math.ceil(approxLen / 2)))
  let prev = p0
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps
    const mt = 1 - t
    const next = {
      x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
      y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
    }
    routeCrossBoundarySegment({ ...params, tool: 'curve', from: prev, to: next })
    prev = next
  }
}
