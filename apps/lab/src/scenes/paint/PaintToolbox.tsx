// Paint toolbox — classic 2-column × 8-row Windows 95 MS Paint tool palette
// with crisp vector pixel icons and the recessed contextual sub-option box
// underneath (brush heads, eraser sizes, airbrush sizes, line widths, zoom,
// selection background mode, shape fill modes, and extra sculpted shape kinds).

import { PaintChromePanel } from './PaintChromePanel'
import {
  BRUSH_HEADS,
  SHAPE_KIND_OPTIONS,
  TOOL_LABELS,
  type BrushHeadId,
  type ShapeFillMode,
  type ShapeKind,
  type ToolId,
} from './paintTypes'

const TOOL_ORDER: readonly ToolId[] = [
  'free-select', 'select',
  'eraser', 'fill',
  'eyedropper', 'magnifier',
  'pencil', 'brush',
  'airbrush', 'text',
  'line', 'curve',
  'rectangle', 'polygon',
  'ellipse', 'rounded-rect',
]

function ToolIcon({ tool }: { readonly tool: ToolId }) {
  switch (tool) {
    case 'free-select':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <path d="M5 3L3 8l3 3-1 4 6-2 4 1-1-5 2-4-5 1-3-3z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 1.5" />
        </svg>
      )
    case 'select':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <rect x="3" y="3" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 1.5" />
        </svg>
      )
    case 'eraser':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <path d="M4 12l6-7 4 3-6 7H4z" fill="#f7a8b8" stroke="currentColor" strokeWidth="1.1" />
          <path d="M8 15h6" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      )
    case 'fill':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <path d="M4 9l5-5 5 5-5 5z" fill="#c0c0c0" stroke="currentColor" strokeWidth="1.1" />
          <path d="M13 10c1 2 2 3 2 4a2 2 0 01-4 0c0-1 1-2 2-4z" fill="#0000ff" />
        </svg>
      )
    case 'eyedropper':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <path d="M12 3l3 3-2 2-3-3z" fill="#000" />
          <path d="M10 5l3 3-7 7H3v-3z" fill="#fff" stroke="currentColor" strokeWidth="1.1" />
        </svg>
      )
    case 'magnifier':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <circle cx="7.5" cy="7.5" r="4.5" fill="#dff2ff" stroke="currentColor" strokeWidth="1.3" />
          <path d="M11 11l4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      )
    case 'pencil':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <path d="M12 3l3 3-8 8-4 1 1-4z" fill="#ffdf6b" stroke="currentColor" strokeWidth="1.1" />
          <path d="M3 15l2-1-1-1z" fill="#000" />
        </svg>
      )
    case 'brush':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <path d="M13 2l3 3-6 6-3-3z" fill="#804000" stroke="currentColor" strokeWidth="1" />
          <path d="M7 8l3 3c-1 3-3 4-7 4 1-2 1-4 4-7z" fill="#000080" />
        </svg>
      )
    case 'airbrush':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <rect x="7" y="8" width="6" height="8" rx="1" fill="#c0c0c0" stroke="currentColor" strokeWidth="1.1" />
          <rect x="8.5" y="5.5" width="3" height="2.5" fill="#444" />
          <circle cx="5" cy="4" r="0.9" fill="#000" />
          <circle cx="3" cy="6.5" r="0.8" fill="#000" />
          <circle cx="5.5" cy="7" r="0.7" fill="#000" />
          <circle cx="3" cy="3.5" r="0.7" fill="#000" />
        </svg>
      )
    case 'text':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <text x="9" y="14" textAnchor="middle" fontFamily="Times New Roman, serif" fontWeight="bold" fontSize="14" fill="currentColor">A</text>
        </svg>
      )
    case 'line':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <line x1="3" y1="15" x2="15" y2="3" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      )
    case 'curve':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <path d="M3 13 Q 7 2, 9 9 T 15 5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      )
    case 'rectangle':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <rect x="2.5" y="4.5" width="13" height="9" fill="#80a0ff" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      )
    case 'polygon':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <polygon points="3,6 10,3 15,8 12,15 5,14 7,10" fill="#c080ff" stroke="currentColor" strokeWidth="1.1" />
        </svg>
      )
    case 'ellipse':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <ellipse cx="9" cy="9" rx="6.5" ry="4.5" fill="#ff8080" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      )
    case 'rounded-rect':
      return (
        <svg viewBox="0 0 18 18" width="16" height="16">
          <rect x="2.5" y="4.5" width="13" height="9" rx="3" fill="#80d0a0" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      )
  }
}

export interface PaintToolboxProps {
  readonly activeTool: ToolId
  readonly onSelectTool: (tool: ToolId) => void
  readonly brushHead: BrushHeadId
  readonly onSelectBrush: (id: BrushHeadId) => void
  readonly eraserSize: number
  readonly onSelectEraser: (size: number) => void
  readonly airbrushSize: number
  readonly onSelectAirbrush: (size: number) => void
  readonly lineWidth: number
  readonly onSelectLineWidth: (width: number) => void
  readonly zoom: number
  readonly onSelectZoom: (zoom: number) => void
  readonly transparentSelection: boolean
  readonly onSetTransparentSelection: (transparent: boolean) => void
  readonly fillMode: ShapeFillMode
  readonly onSelectFillMode: (mode: ShapeFillMode) => void
  readonly activeShapeKind: ShapeKind
  readonly onSelectShapeKind: (kind: ShapeKind) => void
}

const ERASER_SIZES = [4, 8, 12, 20] as const
const AIRBRUSH_SIZES = [8, 16, 28] as const
const LINE_WIDTHS = [1, 2, 3, 5, 8] as const
const ZOOM_LEVELS = [1, 2, 4, 6, 8] as const

export function PaintToolbox({
  activeTool,
  onSelectTool,
  brushHead,
  onSelectBrush,
  eraserSize,
  onSelectEraser,
  airbrushSize,
  onSelectAirbrush,
  lineWidth,
  onSelectLineWidth,
  zoom,
  onSelectZoom,
  transparentSelection,
  onSetTransparentSelection,
  fillMode,
  onSelectFillMode,
  activeShapeKind,
  onSelectShapeKind,
}: PaintToolboxProps) {
  const showShapeOptions = activeTool === 'rectangle' || activeTool === 'ellipse' || activeTool === 'rounded-rect' || activeTool === 'polygon'

  return (
    <PaintChromePanel panelStyle="panel" className="mp-chrome-slot mp-chrome-slot--toolbox">
      <aside className="mp-toolbox" aria-label="Tools">
        <div className="mp-tool-grid">
          {TOOL_ORDER.map((tool) => (
            <button
              key={tool}
              type="button"
              className="mp-tool-btn"
              data-mp-depth="raised"
              aria-pressed={activeTool === tool}
              title={TOOL_LABELS[tool]}
              onClick={() => onSelectTool(tool)}
            >
              <ToolIcon tool={tool} />
            </button>
          ))}
        </div>

        {/* Classic recessed option box beneath the tool buttons */}
        <div className="mp-tool-options" data-mp-depth="sunken">
        {activeTool === 'brush' && (
          <div className="mp-brush-grid" aria-label="Brush head">
            {BRUSH_HEADS.map((head) => (
              <button
                key={head.id}
                type="button"
                className="mp-opt-cell"
                aria-pressed={brushHead === head.id}
                title={head.label}
                onClick={() => onSelectBrush(head.id)}
              >
                <span
                  className={`mp-brush-dot mp-brush-dot--${head.kind}`}
                  style={{ width: `${Math.min(10, head.size)}px`, height: `${head.kind === 'slash' || head.kind === 'backslash' ? 2 : Math.min(10, head.size)}px` }}
                />
              </button>
            ))}
          </div>
        )}

        {activeTool === 'eraser' && (
          <div className="mp-opt-stack" aria-label="Eraser size">
            {ERASER_SIZES.map((s) => (
              <button
                key={s}
                type="button"
                className="mp-opt-row"
                aria-pressed={eraserSize === s}
                onClick={() => onSelectEraser(s)}
              >
                <span className="mp-eraser-sq" style={{ width: `${Math.min(14, s)}px`, height: `${Math.min(14, s)}px` }} />
                <span>{s}px</span>
              </button>
            ))}
          </div>
        )}

        {activeTool === 'airbrush' && (
          <div className="mp-opt-stack" aria-label="Airbrush size">
            {AIRBRUSH_SIZES.map((s) => (
              <button
                key={s}
                type="button"
                className="mp-opt-row"
                aria-pressed={airbrushSize === s}
                onClick={() => onSelectAirbrush(s)}
              >
                <span>{s}px spray</span>
              </button>
            ))}
          </div>
        )}

        {(activeTool === 'line' || activeTool === 'curve') && (
          <div className="mp-opt-stack" aria-label="Line width">
            {LINE_WIDTHS.map((w) => (
              <button
                key={w}
                type="button"
                className="mp-opt-row"
                aria-pressed={lineWidth === w}
                onClick={() => onSelectLineWidth(w)}
              >
                <span className="mp-line-bar" style={{ height: `${w}px` }} />
              </button>
            ))}
          </div>
        )}

        {activeTool === 'magnifier' && (
          <div className="mp-opt-stack" aria-label="Zoom level">
            {ZOOM_LEVELS.map((z) => (
              <button
                key={z}
                type="button"
                className="mp-opt-row"
                aria-pressed={zoom === z}
                onClick={() => onSelectZoom(z)}
              >
                <span>{z}x</span>
              </button>
            ))}
          </div>
        )}

        {(activeTool === 'select' || activeTool === 'free-select') && (
          <div className="mp-opt-stack" aria-label="Selection background">
            <button
              type="button"
              className="mp-opt-row"
              aria-pressed={!transparentSelection}
              onClick={() => onSetTransparentSelection(false)}
            >
              <span>Opaque</span>
            </button>
            <button
              type="button"
              className="mp-opt-row"
              aria-pressed={transparentSelection}
              onClick={() => onSetTransparentSelection(true)}
            >
              <span>Transp.</span>
            </button>
          </div>
        )}

        {showShapeOptions && (
          <div className="mp-opt-stack" aria-label="Shape options">
            <div className="mp-fill-modes">
              {(['outline', 'fill-outline', 'solid'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className="mp-fill-btn"
                  aria-pressed={fillMode === m}
                  title={m === 'outline' ? 'Outline only' : m === 'fill-outline' ? 'Fill + outline' : 'Solid material'}
                  onClick={() => onSelectFillMode(m)}
                >
                  <span className={`mp-fill-swatch mp-fill-swatch--${m}`} />
                </button>
              ))}
            </div>
            {activeTool === 'rectangle' && (
              <div className="mp-shape-picker">
                {SHAPE_KIND_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className="mp-mini-kind"
                    aria-pressed={activeShapeKind === opt.id}
                    title={opt.label}
                    onClick={() => onSelectShapeKind(opt.id)}
                  >
                    {opt.label.slice(0, 4)}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        </div>
      </aside>
    </PaintChromePanel>
  )
}
