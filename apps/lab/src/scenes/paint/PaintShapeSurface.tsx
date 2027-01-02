// Paint shape surface — renders one sculpted Munari material shape `<Surface>`
// with optional per-shape reactive 3D ink canvas and text overlay.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react'
import {
  Surface,
  edgeLight,
  pageShadow,
  requestGpuFrame,
  type GpuGeometry,
  type SurfaceEffectList,
  type SurfaceFrameContext,
} from '@petepetrash/munari/gpu'
import { getMaterialEntry, resolvePaintShapeFinish } from './paintMaterials'
import { polygonSvgPointsAttr } from './paintRaster'
import {
  buildShapeDeform,
  isBoxShapeKind,
  shapeCssBorderRadius,
  shapeKindSupportsPolygonFallback,
  shapeMeshSegments,
  shapeSvgPath,
} from './paintShapeLaw'
import type { InkBuffer } from './paintSurfaceInk'
import type { PaintShape } from './paintTypes'

export const PAINT_STAGE_CANVAS_ID = 'paint-stage'
const HOVER_FOLLOW_MS = 110
const HOVER_SETTLED = 1e-3

interface TiltState {
  rx: number
  ry: number
  lift: number
  aimRx: number
  aimRy: number
  aimLift: number
}

export interface PaintShapeSurfaceProps {
  readonly shape: PaintShape
  readonly zoom: number
  readonly renderOrder: number
  readonly shadowScale: number
  readonly interactive: boolean
  readonly isHovered: boolean
  readonly isSelected: boolean
  readonly inkBuffer: InkBuffer | null
  readonly inkVersion: number
  readonly onScenePresented?: (shapeId: string, presented: boolean) => void
}


interface ShapeSvgProps {
  readonly shape: PaintShape
  readonly widthPx: number
  readonly heightPx: number
  readonly zoom: number
  readonly outlineOnly: boolean
  readonly polygonFallback: boolean
}

function ShapeSvgContent({ shape, widthPx, heightPx, zoom, outlineOnly, polygonFallback }: ShapeSvgProps) {
  const isGlass = getMaterialEntry(shape.material).isGlass
  const isArt = outlineOnly || polygonFallback
  const fill = outlineOnly ? 'none' : 'var(--munari-body, transparent)'
  const stroke = shape.fillMode === 'solid' ? 'none' : shape.rimColor
  const fillOpacity = !outlineOnly && isGlass ? 0.55 : 1
  return (
    <svg
      width={widthPx}
      height={heightPx}
      viewBox={`0 0 ${widthPx} ${heightPx}`}
      className={isArt ? 'mp-shape-art-svg' : 'mp-shape-page-fallback-svg'}
    >
      {shape.kind === 'polygon' && polygonFallback ? (
        <polygon
          points={polygonSvgPointsAttr(shape.kind, widthPx, heightPx, shape.polygonPoints)}
          fill={fill}
          fillOpacity={fillOpacity}
          stroke={stroke}
          strokeWidth={Math.max(1.5, shape.strokeWidth * zoom)}
          strokeLinejoin="round"
        />
      ) : (
        <path
          d={shapeSvgPath(shape.kind, widthPx, heightPx, shape.polygonPoints)}
          fill={fill}
          fillOpacity={fillOpacity}
          stroke={stroke}
          strokeWidth={Math.max(2, shape.strokeWidth * zoom)}
          strokeLinejoin="round"
        />
      )}
    </svg>
  )
}

function shapeRefreshKey(shape: PaintShape, widthPx: number, heightPx: number, inkVersion: number): string {
  const poly = shape.polygonPoints?.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(';') ?? ''
  return [
    shape.kind,
    poly,
    shape.color,
    shape.rimColor,
    shape.fillMode,
    shape.strokeWidth,
    shape.text ?? '',
    shape.fontFamily ?? '',
    shape.fontSize ?? 0,
    shape.fontBold ? 1 : 0,
    shape.fontItalic ? 1 : 0,
    `${widthPx}x${heightPx}`,
    `ink:${inkVersion}`,
  ].join('|')
}

function shapeDeformSignature(shape: PaintShape, widthPx: number, heightPx: number, zoom: number, polygonFallback: boolean): string {
  const poly = shape.polygonPoints?.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(';') ?? ''
  return `${shape.kind}|${shape.profile}|${shape.thickness}|${widthPx}x${heightPx}|${zoom}|${polygonFallback ? 'fb' : 'd'}|${poly}`
}

export function PaintShapeSurface({
  shape,
  zoom,
  renderOrder,
  shadowScale,
  interactive,
  isHovered,
  isSelected,
  inkBuffer,
  inkVersion,
  onScenePresented,
}: PaintShapeSurfaceProps) {
  const widthPx = Math.max(8, Math.round(shape.width * zoom))
  const heightPx = Math.max(8, Math.round(shape.height * zoom))
  const leftPx = shape.x * zoom
  const topPx = shape.y * zoom
  const borderRadius = shapeCssBorderRadius(shape.kind, widthPx, heightPx, zoom)
  const inkCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const hasInk = inkVersion > 0 && inkBuffer !== null

  useLayoutEffect(() => {
    const c = inkCanvasRef.current
    if (!c || !inkBuffer || inkVersion === 0) return
    if (c.width !== inkBuffer.width || c.height !== inkBuffer.height) {
      c.width = inkBuffer.width
      c.height = inkBuffer.height
    }
    const ctx = c.getContext('2d')
    if (!ctx) return
    const img = ctx.createImageData(inkBuffer.width, inkBuffer.height)
    img.data.set(inkBuffer.pixels)
    ctx.putImageData(img, 0, 0)
  }, [inkBuffer, inkVersion])

  const polygonFallback = shapeKindSupportsPolygonFallback(shape)
  const outlineOnly = shape.fillMode === 'outline'
  const deformFn = useMemo(
    () => (outlineOnly || polygonFallback ? null : buildShapeDeform(shape, widthPx, heightPx, zoom)),
    [outlineOnly, polygonFallback, shape, widthPx, heightPx, zoom],
  )
  const isDeformed = deformFn !== null
  const segments = useMemo(
    () => shapeMeshSegments(shape, interactive),
    [shape, interactive],
  )

  const finish = useMemo(
    () => resolvePaintShapeFinish(shape, widthPx, heightPx, isDeformed),
    [shape, widthPx, heightPx, isDeformed],
  )

  const effects = useMemo<SurfaceEffectList>(() => {
    const shadow = pageShadow({
      opacity: Math.max(0, Math.min(0.85, shape.shadowOpacity * shadowScale)),
      blur: Math.max(2, shape.shadowBlur * Math.max(0.6, zoom * 0.7)),
      elevationScale: 0.42,
    })
    return shape.edgeLight ? [shadow, edgeLight()] : [shadow]
  }, [shape.shadowOpacity, shape.shadowBlur, shape.edgeLight, shadowScale, zoom])

  const tiltRef = useRef<TiltState>({ rx: 0, ry: 0, lift: 0, aimRx: 0, aimRy: 0, aimLift: 0 })
  const bentRef = useRef<{ geometry: GpuGeometry; sig: string } | null>(null)
  const deformSig = shapeDeformSignature(shape, widthPx, heightPx, zoom, polygonFallback)

  useEffect(() => {
    const targetLift = shape.hoverTilt && (isHovered || isSelected) ? (isSelected ? 4 : 6) : 0
    tiltRef.current.aimLift = targetLift
    if (!shape.hoverTilt || !isHovered) {
      tiltRef.current.aimRx = 0
      tiltRef.current.aimRy = 0
    }
    requestGpuFrame(PAINT_STAGE_CANVAS_ID)
  }, [isHovered, isSelected, shape.hoverTilt])

  const onFrame = useCallback(
    (ctx: SurfaceFrameContext) => {
      if (deformFn) {
        const last = bentRef.current
        if (!last || last.geometry !== ctx.geometry || last.sig !== deformSig) {
          ctx.deform(deformFn)
          bentRef.current = { geometry: ctx.geometry, sig: deformSig }
        }
      }
      const st = tiltRef.current
      const k = 1 - Math.exp(-ctx.dtMs / HOVER_FOLLOW_MS)
      st.rx += (st.aimRx - st.rx) * k
      st.ry += (st.aimRy - st.ry) * k
      st.lift += (st.aimLift - st.lift) * k
      const moving = Math.abs(st.aimRx - st.rx) > HOVER_SETTLED
        || Math.abs(st.aimRy - st.ry) > HOVER_SETTLED
        || Math.abs(st.aimLift - st.lift) > 0.08
      if (!moving) {
        st.rx = st.aimRx
        st.ry = st.aimRy
        st.lift = st.aimLift
      }
      ctx.setPose({
        ...ctx.basePose,
        z: shape.elevation * Math.max(0.75, zoom * 0.85) + st.lift,
        rx: st.rx,
        ry: st.ry,
        rz: -shape.rotation,
      })
      return moving
    },
    [deformFn, deformSig, shape.elevation, shape.rotation, zoom],
  )

  const hasBorderOutline = shape.fillMode === 'fill-outline' && shape.strokeWidth > 0 && isBoxShapeKind(shape.kind)
  const slotStyle: CSSProperties & { readonly '--mp-shape-rot'?: string } = {
    left: `${leftPx}px`,
    top: `${topPx}px`,
    width: `${widthPx}px`,
    height: `${heightPx}px`,
    '--mp-shape-rot': `${shape.rotation}rad`,
  }

  useEffect(() => () => {
    onScenePresented?.(shape.id, false)
  }, [shape.id, onScenePresented])

  const handlePresentation = useCallback(
    (p: 'page' | 'scene' | null) => onScenePresented?.(shape.id, p === 'scene'),
    [shape.id, onScenePresented],
  )

  return (
    <div className="mp-shape-slot" style={slotStyle}>
      <Surface
        canvasId={PAINT_STAGE_CANVAS_ID}
        inScene
        size={[widthPx, heightPx]}
        finish={finish}
        segments={segments}
        effects={effects}
        renderOrder={renderOrder}
        pointerEvents="none"
        refresh="manual"
        refreshKey={shapeRefreshKey(shape, widthPx, heightPx, inkVersion)}
        onFrame={onFrame}
        onPresentationChange={handlePresentation}
      >
        <div
          className="mp-shape-content"
          style={{
            width: `${widthPx}px`,
            height: `${heightPx}px`,
            // Deformed meshes already map UV borders to their curved silhouette;
            // a CSS border-radius on the captured root would double-clip corners in UV space.
            borderRadius: deformFn ? '0px' : borderRadius,
            border: hasBorderOutline && !outlineOnly ? `${Math.max(1, shape.strokeWidth * zoom)}px solid ${shape.rimColor}` : 'none',
            background: 'transparent',
          }}
        >
          {/* SVG uses var(--munari-body, transparent) so GPU captures stay clear while
              no-WebGPU page presentation shows the exact silhouette & material color. */}
          <ShapeSvgContent
            shape={shape}
            widthPx={widthPx}
            heightPx={heightPx}
            zoom={zoom}
            outlineOnly={outlineOnly}
            polygonFallback={polygonFallback}
          />
          {hasInk && (
            <canvas
              ref={inkCanvasRef}
              width={inkBuffer.width}
              height={inkBuffer.height}
              className="mp-shape-ink-canvas"
            />
          )}
          {shape.text && (
            <div
              className="mp-shape-text"
              style={{
                color: shape.rimColor,
                fontFamily: shape.fontFamily ?? 'Arial, sans-serif',
                fontSize: `${(shape.fontSize ?? 20) * zoom}px`,
                fontWeight: shape.fontBold ? 700 : 400,
                fontStyle: shape.fontItalic ? 'italic' : 'normal',
              }}
            >
              {shape.text}
            </div>
          )}
        </div>
      </Surface>
    </div>
  )
}

