// Paint stage overlay — transparent interaction layer hosting pixel grid,
// SVG tool previews, floating selection, text draft, shape handles, and lamp puck.

import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import { PreviewOverlaySvg, type BoxBounds } from './paintStageHelpers'
import type { PaintShape, Point2D, PolygonDraft, SelectionBuffer, StudioSettings, TextDraft } from './paintTypes'

export interface PaintStageOverlayProps {
  readonly overlayRef: RefObject<HTMLDivElement | null>
  readonly selectionCanvasRef: RefObject<HTMLCanvasElement | null>
  readonly cursorClass: string
  readonly viewW: number
  readonly viewH: number
  readonly zoom: number
  readonly showGrid: boolean
  readonly lineWidth: number
  readonly fgColor: string
  readonly studio: StudioSettings
  readonly linePreview: { readonly p0: Point2D; readonly p1: Point2D; readonly color: string } | null
  readonly previewCurvePath: string | null
  readonly polygonDraft: PolygonDraft | null
  readonly lassoPreview: readonly Point2D[] | null
  readonly marqueePreview: BoxBounds | null
  readonly selection: SelectionBuffer | null
  readonly textDraft: TextDraft | null
  readonly selectedShape: PaintShape | null
  readonly canMoveSelectedShape: boolean
  readonly onStartStroke: (e: ReactPointerEvent<HTMLDivElement>) => void
  readonly onOverlayMove: (e: ReactPointerEvent<HTMLDivElement>) => void
  readonly onOverlayLeave: () => void
  readonly onBeginDragSelection: (e: ReactPointerEvent<HTMLDivElement>) => void
  readonly onSetTextDraft: (draft: TextDraft | null) => void
  readonly onCommitTextToPixels: (draft: TextDraft) => void
  readonly onCommitTextToPlaque: (draft: TextDraft) => void
  readonly onBeginMoveShape: (e: ReactPointerEvent<HTMLElement>, shape: PaintShape) => void
  readonly onBeginRotateShape: (e: ReactPointerEvent<HTMLDivElement>, shape: PaintShape) => void
  readonly onBeginResizeShape: (e: ReactPointerEvent<HTMLDivElement>, shape: PaintShape, handle: string) => void
  readonly onBeginDragLamp: (e: ReactPointerEvent<HTMLDivElement>) => void
}

export function PaintStageOverlay(p: PaintStageOverlayProps) {
  const { textDraft, selectedShape } = p
  return (
    <div
      ref={p.overlayRef}
              className={`mp-overlay ${p.cursorClass}`}
              style={{ width: `${p.viewW}px`, height: `${p.viewH}px` }}
              onPointerDown={p.onStartStroke}
              onPointerMove={p.onOverlayMove}
              onPointerLeave={p.onOverlayLeave}
              onContextMenu={(e) => e.preventDefault()}
            >
              {/* Pixel grid when zoomed in >= 4x */}
              {p.showGrid && p.zoom >= 4 && (
                <div
                  className="mp-pixel-grid"
                  style={{ backgroundSize: `${p.zoom}px ${p.zoom}px` }}
                />
              )}

              <PreviewOverlaySvg
                width={p.viewW}
                height={p.viewH}
                zoom={p.zoom}
                lineWidth={p.lineWidth}
                fgColor={p.fgColor}
                linePreview={p.linePreview}
                previewCurvePath={p.previewCurvePath}
                polygonDraft={p.polygonDraft}
                lassoPreview={p.lassoPreview}
              />

              {/* Marquee drag preview */}
              {p.marqueePreview && (
                <div
                  className="mp-marquee"
                  style={{
                    left: `${p.marqueePreview.x * p.zoom}px`,
                    top: `${p.marqueePreview.y * p.zoom}px`,
                    width: `${p.marqueePreview.w * p.zoom}px`,
                    height: `${p.marqueePreview.h * p.zoom}px`,
                  }}
                />
              )}

              {/* Floating pixel selection buffer */}
              {p.selection && (
                <div
                  className="mp-selection-box"
                  style={{
                    left: `${p.selection.x * p.zoom}px`,
                    top: `${p.selection.y * p.zoom}px`,
                    width: `${p.selection.width * p.zoom}px`,
                    height: `${p.selection.height * p.zoom}px`,
                  }}
                  onPointerDown={p.onBeginDragSelection}
                >
                  <canvas
                    ref={p.selectionCanvasRef}
                    className="mp-raster-canvas"
                    style={{ width: '100%', height: '100%' }}
                  />
                </div>
              )}

              {/* Active text draft input */}
              {textDraft && (
                <div
                  className="mp-text-draft"
                  style={{
                    left: `${textDraft.x * p.zoom}px`,
                    top: `${textDraft.y * p.zoom}px`,
                    width: `${textDraft.width * p.zoom}px`,
                  }}
                >
                  <textarea
                    autoFocus
                    value={textDraft.value}
                    placeholder="Type text..."
                    onChange={(e) => p.onSetTextDraft({ ...textDraft, value: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') p.onSetTextDraft(null)
                    }}
                    style={{
                      color: textDraft.color,
                      background: textDraft.transparentBg ? 'rgba(255,255,255,0.22)' : textDraft.bgColor,
                      fontFamily: textDraft.fontFamily,
                      fontSize: `${textDraft.fontSize * p.zoom}px`,
                      fontWeight: textDraft.bold ? 700 : 400,
                      fontStyle: textDraft.italic ? 'italic' : 'normal',
                      textDecoration: textDraft.underline ? 'underline' : 'none',
                    }}
                  />
                  <div className="mp-text-actions">
                    <button type="button" className="mp-btn" onClick={() => p.onCommitTextToPixels(textDraft)}>
                      Commit Pixels
                    </button>
                    <button type="button" className="mp-btn mp-btn--accent" onClick={() => p.onCommitTextToPlaque(textDraft)}>
                      Material Plaque
                    </button>
                    <button type="button" className="mp-btn" onClick={() => p.onSetTextDraft(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Selected shape bounding box, 8 resize handles & rotation knob */}
              {selectedShape && (
                <div
                  className="mp-shape-bounds"
                  style={{
                    left: `${selectedShape.x * p.zoom}px`,
                    top: `${selectedShape.y * p.zoom}px`,
                    width: `${selectedShape.width * p.zoom}px`,
                    height: `${selectedShape.height * p.zoom}px`,
                    transform: `rotate(${selectedShape.rotation}rad)`,
                    pointerEvents: p.canMoveSelectedShape ? 'auto' : 'none',
                  }}
                  onPointerDown={p.canMoveSelectedShape ? (e) => p.onBeginMoveShape(e, selectedShape) : undefined}
                >
                  <div
                    className="mp-rotate-handle"
                    style={{ pointerEvents: 'auto' }}
                    title="Drag to rotate (hold Shift for 15° steps)"
                    onPointerDown={(e) => p.onBeginRotateShape(e, selectedShape)}
                  />
                  {(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const).map((h) => (
                    <div
                      key={h}
                      className={`mp-handle mp-handle--${h}`}
                      style={{ pointerEvents: 'auto' }}
                      onPointerDown={(e) => p.onBeginResizeShape(e, selectedShape, h)}
                    />
                  ))}
                </div>
              )}

              {/* Draggable Studio Lamp puck when lightMode === 'drag' */}
              {p.studio.lightMode === 'drag' && (
                <div
                  className="mp-lamp-puck"
                  title="Drag to move the studio key light"
                  style={{ left: `${p.studio.lampX * 100}%`, top: `${p.studio.lampY * 100}%` }}
                  onPointerDown={p.onBeginDragLamp}
                >
                  <span aria-hidden>☀</span>
                </div>
              )}
            </div>
  )
}
