// Paint types — shared state shapes, tool identifiers, brush heads, and the
// authentic 28-color Windows 95/98 MS Paint palette for `?scene=paint`.
//
// The law: every shape carries plain serializable data (geometry in document
// px, material preset, colors, profile, and studio parameters) so undo/redo,
// copy/paste, duplication, and flattening operate on immutable snapshots with
// zero renderer handles.
//
// Ownership: this module owns the data model; `paintMaterials.ts` maps presets
// to Munari finishes, `paintShapeLaw.ts` owns 3D deformation, and
// `paintRaster.ts` owns pixel operations.

export type ToolId =
  | 'free-select'
  | 'select'
  | 'eraser'
  | 'fill'
  | 'eyedropper'
  | 'magnifier'
  | 'pencil'
  | 'brush'
  | 'airbrush'
  | 'text'
  | 'line'
  | 'curve'
  | 'rectangle'
  | 'polygon'
  | 'ellipse'
  | 'rounded-rect'

export type ShapeKind =
  | 'rectangle'
  | 'rounded-rect'
  | 'ellipse'
  | 'triangle'
  | 'diamond'
  | 'pentagon'
  | 'hexagon'
  | 'star'
  | 'arrow'
  | 'heart'
  | 'polygon'

export type ShapeFillMode = 'outline' | 'fill-outline' | 'solid'

export type ShapeProfile = 'flat' | 'slab' | 'pillow' | 'dish' | 'crumpled'

export type MaterialPresetId =
  | 'matte-paint'
  | 'lacquer-gloss'
  | 'lacquer-piano'
  | 'polymer-satin'
  | 'aluminum-anodized'
  | 'titanium-brushed'
  | 'foil-crumpled'
  | 'foil-holographic'
  | 'foil-oil-slick'
  | 'velvet'
  | 'ceramic-glaze'
  | 'paper-cold-press'
  | 'paper-kraft'
  | 'rubber-soft'
  | 'rubber-grip'
  | 'wax-candle'
  | 'wax-beeswax'
  | 'glass-clear'
  | 'glass-frosted'
  | 'glass-crystal'

export type MaterialGroup = 'Coats & Paint' | 'Metals & Foils' | 'Tactile & Organic' | 'Glass & Optics'

export type BrushHeadId =
  | 'round-lg'
  | 'round-md'
  | 'round-sm'
  | 'square-lg'
  | 'square-md'
  | 'square-sm'
  | 'slash-lg'
  | 'slash-md'
  | 'slash-sm'
  | 'backslash-lg'
  | 'backslash-md'
  | 'backslash-sm'

export type LightMode = 'studio' | 'pointer' | 'drag'

export interface Point2D {
  readonly x: number
  readonly y: number
}

export interface PaintShape {
  readonly id: string
  readonly kind: ShapeKind
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly rotation: number
  readonly color: string
  readonly rimColor: string
  readonly strokeWidth: number
  readonly fillMode: ShapeFillMode
  readonly material: MaterialPresetId
  readonly profile: ShapeProfile
  readonly elevation: number
  readonly thickness: number
  readonly shadowOpacity: number
  readonly shadowBlur: number
  readonly edgeLight: boolean
  readonly hoverTilt: boolean
  /** Normalized 0..1 vertices inside the shape's box when `kind === 'polygon'`. */
  readonly polygonPoints?: readonly Point2D[]
  /** Optional text printed onto a material plaque. */
  readonly text?: string
  readonly fontFamily?: string
  readonly fontSize?: number
  readonly fontBold?: boolean
  readonly fontItalic?: boolean
}

export interface StudioSettings {
  readonly lightMode: LightMode
  readonly lampX: number
  readonly lampY: number
  readonly lampZ: number
  readonly softbox: boolean
  readonly reflectedWindow: boolean
  readonly shadowScale: number
}

export interface SelectionBuffer {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly transparent: boolean
  readonly bgColor: string
  readonly pixels: Uint8ClampedArray
  /** Optional mask aligned with `pixels` (1 = included, 0 = excluded) for lasso selections. */
  readonly mask?: Uint8Array
}

export interface TextDraft {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly value: string
  readonly fontFamily: string
  readonly fontSize: number
  readonly bold: boolean
  readonly italic: boolean
  readonly underline: boolean
  readonly transparentBg: boolean
  readonly color: string
  readonly bgColor: string
}

export interface CurveDraft {
  readonly stage: 1 | 2
  readonly p0: Point2D
  readonly p3: Point2D
  readonly p1: Point2D
  readonly p2: Point2D
}

export interface PolygonDraft {
  readonly points: readonly Point2D[]
  readonly previewPoint: Point2D | null
}

export interface ShapeInkSnapshot {
  readonly shapeId: string
  readonly width: number
  readonly height: number
  readonly pixels: Uint8ClampedArray
}

export interface HistorySnapshot {
  readonly width: number
  readonly height: number
  readonly pixels: Uint8ClampedArray
  readonly shapes: readonly PaintShape[]
  readonly shapeInks: readonly ShapeInkSnapshot[]
  readonly selectedShapeId: string | null
}

export type ActiveDialog = 'none' | 'attributes' | 'flip-rotate' | 'stretch-skew' | 'about'

export interface PaintClipboard {
  readonly kind: 'shape' | 'pixels'
  readonly shape?: PaintShape
  readonly selection?: SelectionBuffer
}

// Authentic 28-color Windows 95/98 MS Paint palette (top row dark, bottom row bright).
export const CLASSIC_PALETTE: readonly string[] = [
  '#000000', '#808080', '#800000', '#808000', '#008000', '#008080', '#000080',
  '#800080', '#808040', '#004040', '#0080ff', '#004080', '#4000ff', '#804000',
  '#ffffff', '#c0c0c0', '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff',
  '#ff00ff', '#ffff80', '#00ff80', '#80ffff', '#8080ff', '#ff0080', '#ff8040',
]

export const BRUSH_HEADS: readonly { readonly id: BrushHeadId; readonly label: string; readonly size: number; readonly kind: 'round' | 'square' | 'slash' | 'backslash' }[] = [
  { id: 'round-lg', label: 'Large Round', size: 8, kind: 'round' },
  { id: 'round-md', label: 'Medium Round', size: 5, kind: 'round' },
  { id: 'round-sm', label: 'Small Round', size: 2, kind: 'round' },
  { id: 'square-lg', label: 'Large Square', size: 8, kind: 'square' },
  { id: 'square-md', label: 'Medium Square', size: 5, kind: 'square' },
  { id: 'square-sm', label: 'Small Square', size: 2, kind: 'square' },
  { id: 'slash-lg', label: 'Large Slash /', size: 9, kind: 'slash' },
  { id: 'slash-md', label: 'Medium Slash /', size: 6, kind: 'slash' },
  { id: 'slash-sm', label: 'Small Slash /', size: 3, kind: 'slash' },
  { id: 'backslash-lg', label: 'Large Backslash \\', size: 9, kind: 'backslash' },
  { id: 'backslash-md', label: 'Medium Backslash \\', size: 6, kind: 'backslash' },
  { id: 'backslash-sm', label: 'Small Backslash \\', size: 3, kind: 'backslash' },
]

export const SHAPE_KIND_OPTIONS: readonly { readonly id: ShapeKind; readonly label: string }[] = [
  { id: 'rectangle', label: 'Rectangle' },
  { id: 'rounded-rect', label: 'Rounded Rect' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'pentagon', label: 'Pentagon' },
  { id: 'hexagon', label: 'Hexagon' },
  { id: 'star', label: 'Star' },
  { id: 'arrow', label: 'Arrow' },
  { id: 'heart', label: 'Heart' },
]

export const DEFAULT_DOC_WIDTH = 720
export const DEFAULT_DOC_HEIGHT = 480
export const MIN_DOC_SIZE = 64
export const MAX_DOC_SIZE = 1600
export const MAX_HISTORY = 30
export const DEFAULT_SHAPE_RADIUS = 16

export const DEFAULT_STUDIO: StudioSettings = {
  lightMode: 'studio',
  lampX: 0.3,
  lampY: 0.24,
  lampZ: 480,
  softbox: true,
  reflectedWindow: true,
  shadowScale: 1,
}

export const TOOL_HINTS = {
  'free-select': 'Drag to draw a free-form selection cutout. Hold Shift to smear.',
  select: 'Drag to select pixels or click a material shape to move, resize, or sculpt it.',
  eraser: 'Drag to erase pixels or wipe ink off 3D shapes (velvet resists!). Right-drag replaces FG on canvas.',
  fill: 'Click to flood-fill pixels, or click a material shape to recolor it.',
  eyedropper: 'Click pixels for color, or a material shape to copy its color and material.',
  magnifier: 'Click to zoom in (right-click to zoom out). Pick 1x–8x below.',
  pencil: 'Draw directly on 3D shapes or canvas — graphite skips on gloss, catches paper tooth & grip dots!',
  brush: 'Paint on 3D shapes or canvas — stains velvet, glazes glass, streaks on brushed metal.',
  airbrush: 'Spray on 3D shapes or canvas — frosts glass, drips on wet lacquer, mist-coats velvet.',
  text: 'Click or drag to place text. Commit to pixels or turn it into a Material Plaque.',
  line: 'Drag to draw a straight line. Hold Shift to snap to 45° angles.',
  curve: 'Drag baseline, then click twice to pull the two Bézier bends.',
  rectangle: 'Drag to place a sculpted Munari Rectangle. Hold Shift for a square.',
  polygon: 'Click vertices to sculpt a polygon. Double-click or click start to finish.',
  ellipse: 'Drag to place a sculpted Munari Ellipse. Hold Shift for a circle.',
  'rounded-rect': 'Drag to place a sculpted Munari Rounded Rectangle. Hold Shift for a square.',
} as const satisfies Record<ToolId, string>

export const TOOL_LABELS = {
  'free-select': 'Free-Form Select',
  select: 'Select',
  eraser: 'Eraser/Color Eraser',
  fill: 'Fill With Color',
  eyedropper: 'Pick Color',
  magnifier: 'Magnifier',
  pencil: 'Pencil',
  brush: 'Brush',
  airbrush: 'Airbrush',
  text: 'Text',
  line: 'Line',
  curve: 'Curve',
  rectangle: 'Rectangle',
  polygon: 'Polygon',
  ellipse: 'Ellipse',
  'rounded-rect': 'Rounded Rectangle',
} as const satisfies Record<ToolId, string>

export function isShapeTool(tool: ToolId): tool is 'rectangle' | 'ellipse' | 'rounded-rect' | 'polygon' {
  return tool === 'rectangle' || tool === 'ellipse' || tool === 'rounded-rect' || tool === 'polygon'
}
