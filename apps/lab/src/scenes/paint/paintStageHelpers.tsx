// Paint stage helpers — geometry constraints, cursor mapping, SVG previews,
// and shared prop/handle contracts for PaintStage.

import type { Ref } from 'react'
import type { SurfaceLighting } from '@petepetrash/munari/gpu'
import type {
  BrushHeadId,
  PaintShape,
  Point2D,
  PolygonDraft,
  SelectionBuffer,
  ShapeInkSnapshot,
  ShapeKind,
  StudioSettings,
  TextDraft,
  ToolId,
} from './paintTypes'

export const PAINT_STAGE_FOV = 34

export interface PaintStageHandle {
  syncRaster: () => void
  exportPng: () => Promise<string | null>
  getImageData: () => ImageData | null
  putImageData: (width: number, height: number, pixels: Uint8ClampedArray) => void
  getCanvas: () => HTMLCanvasElement | null
  snapshotShapeInks: () => readonly ShapeInkSnapshot[]
  restoreShapeInks: (snapshots: readonly ShapeInkSnapshot[]) => void
  clearShapeInk: (shapeId: string) => void
  clearAllShapeInks: () => void
  cloneShapeInk: (fromId: string, toId: string) => void
  getShapeInkCanvas: (shapeId: string) => HTMLCanvasElement | null
}

export interface PaintStageProps {
  readonly ref?: Ref<PaintStageHandle>
  readonly docWidth: number
  readonly docHeight: number
  readonly zoom: number
  readonly showGrid: boolean
  readonly lighting: SurfaceLighting
  readonly studio: StudioSettings
  readonly onMoveLamp: (nx: number, ny: number) => void
  readonly tool: ToolId
  readonly activeShapeKind: ShapeKind
  readonly brushHead: BrushHeadId
  readonly eraserSize: number
  readonly airbrushSize: number
  readonly lineWidth: number
  readonly transparentSelection: boolean
  readonly drawOnShapes: boolean
  readonly fgColor: string
  readonly bgColor: string
  readonly shapes: readonly PaintShape[]
  readonly selectedShapeId: string | null
  readonly hoveredShapeId: string | null
  readonly selection: SelectionBuffer | null
  readonly textDraft: TextDraft | null
  readonly createDraftShape: (x: number, y: number, w: number, h: number, kind: ShapeKind, polygonPoints?: readonly Point2D[]) => PaintShape
  readonly onCommitSnapshot: () => void
  readonly onAddShape: (shape: PaintShape) => void
  readonly onUpdateShape: (id: string, patch: Partial<PaintShape>, recordHistory?: boolean) => void
  readonly onSelectShape: (id: string | null) => void
  readonly onHoverShape: (id: string | null) => void
  readonly onSetSelection: (sel: SelectionBuffer | null) => void
  readonly onSetTextDraft: (draft: TextDraft | null) => void
  readonly onCommitTextToPixels: (draft: TextDraft) => void
  readonly onCommitTextToPlaque: (draft: TextDraft) => void
  readonly onPickColor: (hex: string, secondary: boolean) => void
  readonly onPickShapeStyle: (shape: PaintShape) => void
  readonly onZoomStep: (delta: number) => void
  readonly onResizeDoc: (width: number, height: number) => void
  readonly onCursorInfo: (pos: Point2D | null, size: Point2D | null) => void
}

export function constrainLine(p0: Point2D, p1: Point2D, shift: boolean): Point2D {
  if (!shift) return p1
  const dx = p1.x - p0.x
  const dy = p1.y - p0.y
  const angle = Math.atan2(dy, dx)
  const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4)
  const dist = Math.hypot(dx, dy)
  return { x: p0.x + Math.cos(snapped) * dist, y: p0.y + Math.sin(snapped) * dist }
}

export interface BoxBounds {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export function constrainBox(p0: Point2D, p1: Point2D, shift: boolean): BoxBounds {
  let dx = p1.x - p0.x
  let dy = p1.y - p0.y
  if (shift) {
    const m = Math.max(Math.abs(dx), Math.abs(dy))
    dx = Math.sign(dx || 1) * m
    dy = Math.sign(dy || 1) * m
  }
  const x = dx < 0 ? p0.x + dx : p0.x
  const y = dy < 0 ? p0.y + dy : p0.y
  return { x, y, w: Math.abs(dx), h: Math.abs(dy) }
}

export function stageCursorClass(tool: ToolId, hoveredShapeId: string | null): string {
  if (tool === 'magnifier') return 'mp-cursor-zoom'
  if (tool === 'eyedropper') return 'mp-cursor-dropper'
  if (tool === 'text') return 'mp-cursor-text'
  if (tool === 'select' && hoveredShapeId) return 'mp-cursor-move'
  return 'mp-cursor-cross'
}

interface PreviewOverlaySvgProps {
  readonly width: number
  readonly height: number
  readonly zoom: number
  readonly lineWidth: number
  readonly fgColor: string
  readonly linePreview: { readonly p0: Point2D; readonly p1: Point2D; readonly color: string } | null
  readonly previewCurvePath: string | null
  readonly polygonDraft: PolygonDraft | null
  readonly lassoPreview: readonly Point2D[] | null
}

export function PreviewOverlaySvg({
  width,
  height,
  zoom,
  lineWidth,
  fgColor,
  linePreview,
  previewCurvePath,
  polygonDraft,
  lassoPreview,
}: PreviewOverlaySvgProps) {
  return (
    <svg className="mp-preview-svg" width={width} height={height}>
      {linePreview && (
        <line
          x1={linePreview.p0.x * zoom}
          y1={linePreview.p0.y * zoom}
          x2={linePreview.p1.x * zoom}
          y2={linePreview.p1.y * zoom}
          stroke={linePreview.color}
          strokeWidth={Math.max(1, lineWidth * zoom)}
          strokeLinecap="round"
        />
      )}
      {previewCurvePath && (
        <path
          d={previewCurvePath}
          fill="none"
          stroke={fgColor}
          strokeWidth={Math.max(1, lineWidth * zoom)}
          strokeLinecap="round"
        />
      )}
      {polygonDraft && polygonDraft.points.length > 0 && (
        <polyline
          points={[...polygonDraft.points, ...(polygonDraft.previewPoint ? [polygonDraft.previewPoint] : [])]
            .map((p) => `${p.x * zoom},${p.y * zoom}`)
            .join(' ')}
          fill="none"
          stroke={fgColor}
          strokeWidth={Math.max(1.5, lineWidth * zoom)}
          strokeDasharray="4 3"
        />
      )}
      {lassoPreview && lassoPreview.length > 1 && (
        <polyline
          points={lassoPreview.map((p) => `${p.x * zoom},${p.y * zoom}`).join(' ')}
          fill="rgba(0,120,215,0.08)"
          stroke="#0078d7"
          strokeWidth={1.5}
          strokeDasharray="4 3"
        />
      )}
    </svg>
  )
}

