// Paint stage — hosts the WebGPU `<SurfaceCanvas>`, raster backdrop,
// sculpted Munari shapes, interactive overlay, and PNG compositing.

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  Surface,
  SurfaceCanvas,
  createDynamicManifestDriver,
  createGpuDataTexture,
  requestGpuFrame,
  type FollowedPress,
} from '@petepetrash/munari/gpu'
import { paintBackdropManifest } from './paintBackdropManifest'
import { PREWARM_SURFACES } from './paintMaterials'
import { PAINT_STAGE_CANVAS_ID as CANVAS_ID, PaintShapeSurface } from './PaintShapeSurface'
import { PaintStageOverlay } from './PaintStageOverlay'
import {
  PAINT_STAGE_FOV as FOV,
  stageCursorClass,
  type PaintStageHandle,
  type PaintStageProps,
} from './paintStageHelpers'
import {
  blitSelection,
} from './paintRaster'
import {
  cloneInkEntry,
  inkEntryToCanvas,
  restoreInkStore,
  snapshotInkStore,
  type ShapeInkEntry,
} from './paintStrokeRouter'
import { hitTestShape } from './paintShapeLaw'
import { exportStagePng, floatingExportLayer } from './paintStageExport'
import { createDrawGestures } from './paintStageDraw'
import { createHandleHandlers } from './paintStageHandles'
import {
  type CurveDraft,
  type PaintShape,
  type Point2D,
  type PolygonDraft,
  type SelectionBuffer,
} from './paintTypes'

export type { PaintStageHandle, PaintStageProps }

export function PaintStage({
  ref,
  docWidth,
  docHeight,
  zoom,
  showGrid,
  lighting,
  studio,
  onMoveLamp,
  tool,
  activeShapeKind,
  brushHead,
  eraserSize,
  airbrushSize,
  lineWidth,
  transparentSelection,
  drawOnShapes,
  fgColor,
  bgColor,
  shapes,
  selectedShapeId,
  hoveredShapeId,
  selection,
  textDraft,
  createDraftShape,
  onCommitSnapshot,
  onAddShape,
  onUpdateShape,
  onSelectShape,
  onHoverShape,
  onSetSelection,
  onSetTextDraft,
  onCommitTextToPixels,
  onCommitTextToPlaque,
  onPickColor,
  onPickShapeStyle,
  onZoomStep,
  onResizeDoc,
  onCursorInfo,
}: PaintStageProps) {
  const rasterCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const docFrameRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const activePressRef = useRef<FollowedPress | null>(null)
  const airbrushTimerRef = useRef<number | null>(null)
  const selectionCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const inkStoreRef = useRef<Map<string, ShapeInkEntry>>(new Map())
  const dirtyShapesRef = useRef<Set<string>>(new Set())
  const inkFlushRafRef = useRef<number | null>(null)
  const strokeSeedRef = useRef(1)
  const [inkVersions, setInkVersions] = useState<ReadonlyMap<string, number>>(() => new Map())

  const viewContext = useMemo(
    () => ({ docWidth, docHeight, zoom, fovDeg: FOV }),
    [docWidth, docHeight, zoom],
  )

  const flushDirtyInks = useCallback(() => {
    inkFlushRafRef.current = null
    if (dirtyShapesRef.current.size === 0) return
    const dirty = [...dirtyShapesRef.current]
    dirtyShapesRef.current.clear()
    setInkVersions((prev) => {
      const next = new Map(prev)
      for (const id of dirty) {
        const entry = inkStoreRef.current.get(id)
        if (entry) {
          entry.version += 1
          next.set(id, entry.version)
        } else {
          next.delete(id)
        }
      }
      return next
    })
  }, [])

  const markShapeInkDirty = useCallback((shapeId: string) => {
    dirtyShapesRef.current.add(shapeId)
    if (inkFlushRafRef.current === null) {
      inkFlushRafRef.current = requestAnimationFrame(flushDirtyInks)
    }
  }, [flushDirtyInks])

  const syncAllInkVersions = useCallback(() => {
    const next = new Map<string, number>()
    for (const [id, entry] of inkStoreRef.current) {
      next.set(id, entry.version)
    }
    setInkVersions(next)
  }, [])
  const presentedRef = useRef<Set<string>>(new Set())
  const onScenePresented = useCallback((id: string, ok: boolean) => {
    if (ok) presentedRef.current.add(id)
    else presentedRef.current.delete(id)
  }, [])

  const [previewShape, setPreviewShape] = useState<PaintShape | null>(null)
  const [linePreview, setLinePreview] = useState<{ p0: Point2D; p1: Point2D; color: string } | null>(null)
  const [curveDraft, setCurveDraft] = useState<CurveDraft | null>(null)
  const [polygonDraft, setPolygonDraft] = useState<PolygonDraft | null>(null)
  const [lassoPreview, setLassoPreview] = useState<readonly Point2D[] | null>(null)
  const [marqueePreview, setMarqueePreview] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [docResizePreview, setDocResizePreview] = useState<{ w: number; h: number } | null>(null)

  const dataTexture = useMemo(() => createGpuDataTexture('rgba8unorm'), [])
  const backdropDriver = useMemo(
    () =>
      createDynamicManifestDriver(paintBackdropManifest, [
        { textureBinding: 1, samplerBinding: 2, filter: 'nearest', getView: dataTexture.getView },
      ]),
    [dataTexture],
  )

  useEffect(() => () => {
    dataTexture.dispose()
    activePressRef.current?.cancel()
    if (airbrushTimerRef.current !== null) window.clearInterval(airbrushTimerRef.current)
    if (inkFlushRafRef.current !== null) cancelAnimationFrame(inkFlushRafRef.current)
  }, [dataTexture])

  const syncRaster = useCallback(() => {
    const canvas = rasterCanvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const copy = new Uint8Array(img.data.buffer.slice(0))
    dataTexture.update(canvas.width, canvas.height, copy)
    requestGpuFrame(CANVAS_ID)
  }, [dataTexture])

  useImperativeHandle(
    ref,
    () => ({
      syncRaster,
      getCanvas: () => rasterCanvasRef.current,
      snapshotShapeInks: () => snapshotInkStore(inkStoreRef.current),
      restoreShapeInks: (snapshots) => {
        restoreInkStore(inkStoreRef.current, snapshots)
        syncAllInkVersions()
        requestGpuFrame(CANVAS_ID)
      },
      clearShapeInk: (shapeId) => {
        inkStoreRef.current.delete(shapeId)
        syncAllInkVersions()
        requestGpuFrame(CANVAS_ID)
      },
      clearAllShapeInks: () => {
        inkStoreRef.current.clear()
        dirtyShapesRef.current.clear()
        setInkVersions(new Map())
        requestGpuFrame(CANVAS_ID)
      },
      cloneShapeInk: (fromId, toId) => {
        if (cloneInkEntry(inkStoreRef.current, fromId, toId)) {
          syncAllInkVersions()
          requestGpuFrame(CANVAS_ID)
        }
      },
      getShapeInkCanvas: (shapeId) => inkEntryToCanvas(inkStoreRef.current.get(shapeId)),
      getImageData: () => {
        const c = rasterCanvasRef.current
        const ctx = c?.getContext('2d', { willReadFrequently: true })
        if (!c || !ctx) return null
        return ctx.getImageData(0, 0, c.width, c.height)
      },
      putImageData: (w: number, h: number, pixels: Uint8ClampedArray) => {
        const c = rasterCanvasRef.current
        if (!c) return
        if (c.width !== w || c.height !== h) {
          c.width = w
          c.height = h
        }
        const ctx = c.getContext('2d', { willReadFrequently: true })
        if (!ctx) return
        const img = ctx.createImageData(w, h)
        img.data.set(pixels)
        ctx.putImageData(img, 0, 0)
        syncRaster()
      },
      exportPng: async () => exportStagePng(
        rasterCanvasRef.current, docFrameRef.current, stageRef.current, shapes,
        (id) => inkEntryToCanvas(inkStoreRef.current.get(id)),
        shapes.every((s) => presentedRef.current.has(s.id)),
        floatingExportLayer(selectionCanvasRef.current, selection),
      ),
    }),
    [syncRaster, syncAllInkVersions, shapes, selection],
  )

  // Keep the floating selection preview canvas painted whenever the selection changes.
  useLayoutEffect(() => {
    const sc = selectionCanvasRef.current
    if (!sc || !selection) return
    sc.width = selection.width
    sc.height = selection.height
    const sctx = sc.getContext('2d')
    if (!sctx) return
    const img = sctx.createImageData(selection.width, selection.height)
    img.data.set(selection.pixels)
    if (selection.transparent || selection.mask) {
      const clean = selection.bgColor.replace('#', '')
      const r = Number.parseInt(clean.slice(0, 2), 16)
      const g = Number.parseInt(clean.slice(2, 4), 16)
      const b = Number.parseInt(clean.slice(4, 6), 16)
      for (let i = 0; i < selection.width * selection.height; i += 1) {
        if (selection.mask && selection.mask[i] !== 1) {
          img.data[i * 4 + 3] = 0
        } else if (
          selection.transparent
          && img.data[i * 4] === r
          && img.data[i * 4 + 1] === g
          && img.data[i * 4 + 2] === b
        ) {
          img.data[i * 4 + 3] = 0
        }
      }
    }
    sctx.putImageData(img, 0, 0)
  }, [selection])

  // Clear in-progress multi-step drafts when switching tools.
  useEffect(() => {
    if (tool !== 'curve') setCurveDraft(null)
    if (tool !== 'polygon') setPolygonDraft(null)
  }, [tool])

  const viewW = docWidth * zoom
  const viewH = docHeight * zoom

  const clientToDoc = useCallback(
    (clientX: number, clientY: number): Point2D => {
      const rect = overlayRef.current?.getBoundingClientRect()
      if (!rect) return { x: 0, y: 0 }
      return {
        x: (clientX - rect.left) / zoom,
        y: (clientY - rect.top) / zoom,
      }
    },
    [zoom],
  )

  const commitSelectionToRaster = useCallback(
    (sel: SelectionBuffer) => {
      const c = rasterCanvasRef.current
      const ctx = c?.getContext('2d', { willReadFrequently: true })
      if (!c || !ctx) return
      const img = ctx.getImageData(0, 0, c.width, c.height)
      blitSelection(img.data, c.width, c.height, sel)
      ctx.putImageData(img, 0, 0)
      syncRaster()
    },
    [syncRaster],
  )

  const findTopShapeAt = useCallback(
    (pt: Point2D): PaintShape | null => {
      for (let i = shapes.length - 1; i >= 0; i -= 1) {
        const s = shapes[i]!
        if (hitTestShape(s, pt.x, pt.y, viewContext)) return s
      }
      return null
    },
    [shapes, viewContext],
  )


  const {
    beginMoveShape,
    beginResizeShape,
    beginRotateShape,
    beginDragSelection,
    beginDragLamp,
    beginDocResize,
  } = createHandleHandlers({
    zoom, docWidth, docHeight, overlayRef, activePressRef, selection,
    commitSelectionToRaster, onCommitSnapshot, onUpdateShape, onSetSelection,
    onMoveLamp, onResizeDoc, onSetDocResizePreview: setDocResizePreview, onCursorInfo,
  })

  const {
    startSelectGesture,
    startShapeGesture,
    dispatchRasterTool,
  } = createDrawGestures({
    tool, fgColor, bgColor, brushHead, eraserSize, airbrushSize, lineWidth,
    transparentSelection, drawOnShapes, shapes, selection, curveDraft, viewContext,
    activePressRef, airbrushTimerRef, strokeSeedRef, inkStoreRef,
    clientToDoc, findTopShapeAt, commitSelectionToRaster, beginMoveShape,
    createDraftShape, markShapeInkDirty, syncRaster,
    setLinePreview, setCurveDraft, setMarqueePreview, setLassoPreview, setPreviewShape,
    onCommitSnapshot, onAddShape, onUpdateShape, onSelectShape, onSetSelection,
    onPickColor, onPickShapeStyle, onZoomStep, onCursorInfo,
  })

  const isOverlayControl = (t: EventTarget) =>
    t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement || t instanceof HTMLButtonElement

  const startStroke = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (isOverlayControl(event.target)) return
    event.preventDefault()
    const overlay = overlayRef.current
    if (!overlay) return
    const isSecondary = event.button === 2
    const startPt = clientToDoc(event.clientX, event.clientY)
    const c = rasterCanvasRef.current
    const ctx = c?.getContext('2d', { willReadFrequently: true }) ?? null
    if (textDraft && tool !== 'text') onCommitTextToPixels(textDraft)
    if (event.altKey) {
      const hit = findTopShapeAt(startPt)
      if (hit) { onSelectShape(hit.id); return }
    }
    if (tool === 'polygon') return handlePolygonClick(startPt, event.detail >= 2)
    if (tool === 'text') return openTextDraftAt(startPt)
    if (tool === 'select') return startSelectGesture(event, overlay, startPt, c, ctx)
    if (tool === 'rectangle' || tool === 'ellipse' || tool === 'rounded-rect') {
      return startShapeGesture(event, overlay, startPt, tool === 'rectangle' ? activeShapeKind : tool)
    }
    if (c && ctx) dispatchRasterTool(event, overlay, startPt, isSecondary ? bgColor : fgColor, isSecondary, c, ctx)
  }

  const handlePolygonClick = (startPt: Point2D, isDouble: boolean) => {
    if (!polygonDraft) {
      setPolygonDraft({ points: [startPt], previewPoint: startPt })
      return
    }
    const first = polygonDraft.points[0]!
    const closeEnough = polygonDraft.points.length >= 3 && Math.hypot(startPt.x - first.x, startPt.y - first.y) <= 10 / zoom
    if (closeEnough || isDouble) finalizePolygon(polygonDraft.points)
    else setPolygonDraft({ points: [...polygonDraft.points, startPt], previewPoint: startPt })
  }

  const openTextDraftAt = (startPt: Point2D) => {
    if (textDraft) onCommitTextToPixels(textDraft)
    onSetTextDraft({
      x: Math.max(4, Math.min(docWidth - 160, Math.round(startPt.x))),
      y: Math.max(4, Math.min(docHeight - 50, Math.round(startPt.y))),
      width: 220, height: 64, value: '',
      fontFamily: 'Arial, sans-serif', fontSize: 22, bold: true, italic: false, underline: false,
      transparentBg: true, color: fgColor, bgColor,
    })
  }

  const finalizePolygon = (points: readonly Point2D[]) => {
    if (points.length < 3) {
      setPolygonDraft(null)
      return
    }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const p of points) {
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
    const w = Math.max(12, Math.round(maxX - minX))
    const h = Math.max(12, Math.round(maxY - minY))
    const normalized = points.map((p) => ({
      x: (p.x - minX) / w,
      y: (p.y - minY) / h,
    }))
    onCommitSnapshot()
    onAddShape(createDraftShape(Math.round(minX), Math.round(minY), w, h, 'polygon', normalized))
    setPolygonDraft(null)
  }

  const handleOverlayMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (activePressRef.current) return
    const pt = clientToDoc(event.clientX, event.clientY)
    onCursorInfo(pt, null)
    if (polygonDraft) {
      setPolygonDraft({ ...polygonDraft, previewPoint: pt })
    }
    const hit = findTopShapeAt(pt)
    if ((hit?.id ?? null) !== hoveredShapeId) {
      onHoverShape(hit?.id ?? null)
    }
  }

  const selectedShape = shapes.find((s) => s.id === selectedShapeId) ?? null
  const cursorClass = stageCursorClass(tool, hoveredShapeId)

  const previewCurvePath = curveDraft
    ? `M ${curveDraft.p0.x * zoom} ${curveDraft.p0.y * zoom} C ${curveDraft.p1.x * zoom} ${curveDraft.p1.y * zoom}, ${curveDraft.p2.x * zoom} ${curveDraft.p2.y * zoom}, ${curveDraft.p3.x * zoom} ${curveDraft.p3.y * zoom}`
    : null

  return (
    <div ref={stageRef} className="mp-canvas-well">
      <div className="mp-doc-pad">
        <div
          ref={docFrameRef}
          className="mp-doc-frame"
          style={{ width: `${viewW}px`, height: `${viewH}px` }}
        >
          <SurfaceCanvas
            id={CANVAS_ID}
            lighting={lighting}
            fov={FOV}
            overscan={-1}
            style={{ width: `${viewW}px`, height: `${viewH}px`, overflow: 'visible' }}
          >
            <Surface.Prewarm surfaces={PREWARM_SURFACES} />

            {/* Live 2D raster canvas drawn into WebGPU at z=0 for glass refraction & cast shadows. */}
            <div className="mp-raster-slot" style={{ width: `${viewW}px`, height: `${viewH}px` }}>
              <Surface
                canvasId={CANVAS_ID}
                inScene
                size={[viewW, viewH]}
                renderOrder={-1}
                pointerEvents="none"
                refresh="manual"
                materialFactory={backdropDriver.factory}
              >
                <canvas
                  ref={rasterCanvasRef}
                  width={docWidth}
                  height={docHeight}
                  className="mp-raster-canvas"
                  style={{ width: `${viewW}px`, height: `${viewH}px` }}
                />
              </Surface>
            </div>

            {/* Sculpted shapes */}
            {shapes.map((shape, idx) => (
              <PaintShapeSurface
                key={shape.id}
                shape={shape}
                zoom={zoom}
                renderOrder={1 + idx}
                shadowScale={studio.shadowScale}
                interactive={false}
                isHovered={hoveredShapeId === shape.id}
                isSelected={selectedShapeId === shape.id}
                inkBuffer={inkStoreRef.current.get(shape.id)?.buffer ?? null}
                inkVersion={inkVersions.get(shape.id) ?? 0}
                onScenePresented={onScenePresented}
              />
            ))}

            {/* Preview shape */}
            {previewShape && (
              <PaintShapeSurface
                shape={previewShape}
                zoom={zoom}
                renderOrder={100 + shapes.length}
                shadowScale={studio.shadowScale}
                interactive
                isHovered={false}
                isSelected={false}
                inkBuffer={null}
                inkVersion={0}
              />
            )}

            <PaintStageOverlay
              overlayRef={overlayRef}
              selectionCanvasRef={selectionCanvasRef}
              cursorClass={cursorClass}
              viewW={viewW}
              viewH={viewH}
              zoom={zoom}
              showGrid={showGrid}
              lineWidth={lineWidth}
              fgColor={fgColor}
              studio={studio}
              linePreview={linePreview}
              previewCurvePath={previewCurvePath}
              polygonDraft={polygonDraft}
              lassoPreview={lassoPreview}
              marqueePreview={marqueePreview}
              selection={selection}
              textDraft={textDraft}
              selectedShape={selectedShape}
              canMoveSelectedShape={tool === 'select' || tool === 'free-select'}
              onStartStroke={startStroke}
              onOverlayMove={handleOverlayMove}
              onOverlayLeave={() => {
                onCursorInfo(null, null)
                onHoverShape(null)
              }}
              onBeginDragSelection={beginDragSelection}
              onSetTextDraft={onSetTextDraft}
              onCommitTextToPixels={onCommitTextToPixels}
              onCommitTextToPlaque={onCommitTextToPlaque}
              onBeginMoveShape={beginMoveShape}
              onBeginRotateShape={beginRotateShape}
              onBeginResizeShape={beginResizeShape}
              onBeginDragLamp={beginDragLamp}
            />
          </SurfaceCanvas>

          {/* Resize outline */}
          {docResizePreview && (
            <div
              className="mp-doc-resize-preview"
              style={{ width: `${docResizePreview.w * zoom}px`, height: `${docResizePreview.h * zoom}px` }}
            />
          )}

          {/* Resize handles */}
          <div className="mp-doc-handle mp-doc-handle--e" onPointerDown={(e) => beginDocResize(e, 'e')} />
          <div className="mp-doc-handle mp-doc-handle--s" onPointerDown={(e) => beginDocResize(e, 's')} />
          <div className="mp-doc-handle mp-doc-handle--se" onPointerDown={(e) => beginDocResize(e, 'se')} />
        </div>
      </div>
    </div>
  )
}
