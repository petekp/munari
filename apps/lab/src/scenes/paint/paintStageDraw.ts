// Paint stage draw gestures — curve, select, lasso, shape, freehand, line,
// and instant click tools (magnifier, eyedropper, flood fill).

import type { Dispatch, PointerEvent as ReactPointerEvent, RefObject, SetStateAction } from 'react'
import { followPress, type FollowedPress } from '@petepetrash/munari/gpu'
import { constrainBox, constrainLine, type BoxBounds } from './paintStageHelpers'
import { extractLassoSelection, extractRectSelection, floodFill, samplePixelHex } from './paintRaster'
import { routeCrossBoundaryCurve, routeCrossBoundarySegment, type ShapeInkEntry } from './paintStrokeRouter'
import type { ShapeViewContext } from './paintShapeLaw'
import type {
  BrushHeadId,
  CurveDraft,
  PaintShape,
  Point2D,
  SelectionBuffer,
  ShapeKind,
  ToolId,
} from './paintTypes'

export interface PaintDrawCtx {
  readonly tool: ToolId
  readonly fgColor: string
  readonly bgColor: string
  readonly brushHead: BrushHeadId
  readonly eraserSize: number
  readonly airbrushSize: number
  readonly lineWidth: number
  readonly transparentSelection: boolean
  readonly drawOnShapes: boolean
  readonly shapes: readonly PaintShape[]
  readonly selection: SelectionBuffer | null
  readonly curveDraft: CurveDraft | null
  readonly viewContext: ShapeViewContext
  readonly activePressRef: RefObject<FollowedPress | null>
  readonly airbrushTimerRef: RefObject<number | null>
  readonly strokeSeedRef: RefObject<number>
  readonly inkStoreRef: RefObject<Map<string, ShapeInkEntry>>
  readonly clientToDoc: (cx: number, cy: number) => Point2D
  readonly findTopShapeAt: (pt: Point2D) => PaintShape | null
  readonly commitSelectionToRaster: (sel: SelectionBuffer) => void
  readonly beginMoveShape: (e: ReactPointerEvent<HTMLElement>, shape: PaintShape) => void
  readonly createDraftShape: (x: number, y: number, w: number, h: number, kind: ShapeKind) => PaintShape
  readonly markShapeInkDirty: (id: string) => void
  readonly syncRaster: () => void
  readonly setLinePreview: Dispatch<SetStateAction<{ p0: Point2D; p1: Point2D; color: string } | null>>
  readonly setCurveDraft: Dispatch<SetStateAction<CurveDraft | null>>
  readonly setMarqueePreview: Dispatch<SetStateAction<BoxBounds | null>>
  readonly setLassoPreview: Dispatch<SetStateAction<readonly Point2D[] | null>>
  readonly setPreviewShape: Dispatch<SetStateAction<PaintShape | null>>
  readonly onCommitSnapshot: () => void
  readonly onAddShape: (shape: PaintShape) => void
  readonly onUpdateShape: (id: string, patch: Partial<PaintShape>, recordHistory?: boolean) => void
  readonly onSelectShape: (id: string | null) => void
  readonly onSetSelection: (sel: SelectionBuffer | null) => void
  readonly onPickColor: (hex: string, secondary: boolean) => void
  readonly onPickShapeStyle: (shape: PaintShape) => void
  readonly onZoomStep: (delta: number) => void
  readonly onCursorInfo: (pos: Point2D | null, size: Point2D | null) => void
}

export function createDrawGestures(d: PaintDrawCtx) {
  const {
    tool,
    fgColor,
    bgColor,
    brushHead,
    eraserSize,
    airbrushSize,
    lineWidth,
    transparentSelection,
    drawOnShapes,
    shapes,
    selection,
    curveDraft,
    viewContext,
    activePressRef,
    airbrushTimerRef,
    strokeSeedRef,
    inkStoreRef,
    clientToDoc,
    findTopShapeAt,
    commitSelectionToRaster,
    beginMoveShape,
    createDraftShape,
    markShapeInkDirty,
    syncRaster,
    setLinePreview,
    setCurveDraft,
    setMarqueePreview,
    setLassoPreview,
    setPreviewShape,
    onCommitSnapshot,
    onAddShape,
    onUpdateShape,
    onSelectShape,
    onSetSelection,
    onPickColor,
    onPickShapeStyle,
    onZoomStep,
    onCursorInfo
  } = d

  const startCurveGesture = (
    event: ReactPointerEvent<HTMLDivElement>,
    overlay: HTMLDivElement,
    startPt: Point2D,
    activeColor: string,
    c: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
  ) => {
    if (!curveDraft) {
      const press = followPress(event.nativeEvent, {
        move: (mv) => {
          const p1 = constrainLine(startPt, clientToDoc(mv.clientX, mv.clientY), mv.shiftKey)
          setLinePreview({ p0: startPt, p1, color: activeColor })
          onCursorInfo(p1, { x: Math.abs(p1.x - startPt.x), y: Math.abs(p1.y - startPt.y) })
        },
        end: (rel) => {
          activePressRef.current = null
          setLinePreview(null)
          const endPt = rel ? constrainLine(startPt, clientToDoc(rel.clientX, rel.clientY), rel.shiftKey) : startPt
          if (Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y) >= 2) {
            setCurveDraft({ stage: 1, p0: startPt, p3: endPt, p1: startPt, p2: endPt })
          }
        },
      })
      press.capture(overlay)
      activePressRef.current = press
      return
    }
    const stage1 = curveDraft.stage === 1
    const press = followPress(event.nativeEvent, {
      move: (mv) => {
        const p = clientToDoc(mv.clientX, mv.clientY)
        setCurveDraft((cur) => (cur ? (stage1 ? { ...cur, p1: p, p2: p } : { ...cur, p2: p }) : null))
      },
      end: (rel) => {
        activePressRef.current = null
        const p = rel ? clientToDoc(rel.clientX, rel.clientY) : startPt
        if (stage1) {
          setCurveDraft((cur) => (cur ? { ...cur, stage: 2, p1: p, p2: p } : null))
          return
        }
        onCommitSnapshot()
        const img = ctx.getImageData(0, 0, c.width, c.height)
        let rasterDirty = false
        routeCrossBoundaryCurve(
          {
            tool: 'curve',
            activeColor,
            bgColor,
            fgColor,
            isSecondary: false,
            brushHead,
            eraserSize,
            airbrushSize,
            lineWidth,
            strokeSeed: (strokeSeedRef.current += 1),
            drawOnShapes,
            shapes,
            view: viewContext,
            rasterData: img.data,
            rasterW: c.width,
            rasterH: c.height,
            inkStore: inkStoreRef.current,
            markShapeDirty: markShapeInkDirty,
            markRasterDirty: () => { rasterDirty = true },
          },
          curveDraft.p0,
          curveDraft.p1,
          p,
          curveDraft.p3,
        )
        if (rasterDirty) {
          ctx.putImageData(img, 0, 0)
          syncRaster()
        }
        setCurveDraft(null)
      },
    })
    press.capture(overlay)
    activePressRef.current = press
  }

  const startSelectGesture = (
    event: ReactPointerEvent<HTMLDivElement>,
    overlay: HTMLDivElement,
    startPt: Point2D,
    c: HTMLCanvasElement | null,
    ctx: CanvasRenderingContext2D | null,
  ) => {
    if (selection) {
      commitSelectionToRaster(selection)
      onSetSelection(null)
    }
    const hitShape = findTopShapeAt(startPt)
    if (hitShape) {
      onSelectShape(hitShape.id)
      beginMoveShape(event, hitShape)
      return
    }
    onSelectShape(null)
    if (!c || !ctx) return
    const press = followPress(event.nativeEvent, {
      move: (mv) => {
        const box = constrainBox(startPt, clientToDoc(mv.clientX, mv.clientY), false)
        setMarqueePreview(box)
        onCursorInfo(clientToDoc(mv.clientX, mv.clientY), { x: box.w, y: box.h })
      },
      end: (rel) => {
        activePressRef.current = null
        setMarqueePreview(null)
        if (!rel) return
        const box = constrainBox(startPt, clientToDoc(rel.clientX, rel.clientY), false)
        if (box.w < 2 || box.h < 2) return
        onCommitSnapshot()
        const img = ctx.getImageData(0, 0, c.width, c.height)
        const sel = extractRectSelection(img.data, c.width, c.height, box.x, box.y, box.w, box.h, bgColor, transparentSelection, true)
        ctx.putImageData(img, 0, 0)
        syncRaster()
        if (sel) onSetSelection(sel)
      },
    })
    press.capture(overlay)
    activePressRef.current = press
  }

  const startLassoGesture = (
    event: ReactPointerEvent<HTMLDivElement>,
    overlay: HTMLDivElement,
    startPt: Point2D,
    c: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
  ) => {
    if (selection) {
      commitSelectionToRaster(selection)
      onSetSelection(null)
    }
    const pts: Point2D[] = [startPt]
    setLassoPreview(pts)
    const press = followPress(event.nativeEvent, {
      move: (mv) => {
        const p = clientToDoc(mv.clientX, mv.clientY)
        pts.push(p)
        setLassoPreview([...pts])
        onCursorInfo(p, null)
      },
      end: () => {
        activePressRef.current = null
        setLassoPreview(null)
        if (pts.length < 3) return
        onCommitSnapshot()
        const img = ctx.getImageData(0, 0, c.width, c.height)
        const sel = extractLassoSelection(img.data, c.width, c.height, pts, bgColor, transparentSelection, true)
        ctx.putImageData(img, 0, 0)
        syncRaster()
        if (sel) onSetSelection(sel)
      },
    })
    press.capture(overlay)
    activePressRef.current = press
  }

  const startShapeGesture = (event: ReactPointerEvent<HTMLDivElement>, overlay: HTMLDivElement, startPt: Point2D, kind: ShapeKind) => {
    const press = followPress(event.nativeEvent, {
      move: (mv) => {
        const box = constrainBox(startPt, clientToDoc(mv.clientX, mv.clientY), mv.shiftKey)
        if (box.w >= 6 && box.h >= 6) setPreviewShape(createDraftShape(box.x, box.y, box.w, box.h, kind))
        onCursorInfo(clientToDoc(mv.clientX, mv.clientY), { x: box.w, y: box.h })
      },
      end: (rel) => {
        activePressRef.current = null
        setPreviewShape(null)
        if (!rel) return
        const box = constrainBox(startPt, clientToDoc(rel.clientX, rel.clientY), rel.shiftKey)
        if (box.w < 8 || box.h < 8) return
        onCommitSnapshot()
        onAddShape(createDraftShape(Math.round(box.x), Math.round(box.y), Math.round(box.w), Math.round(box.h), kind))
      },
    })
    press.capture(overlay)
    activePressRef.current = press
  }

  const startFreehandGesture = (
    event: ReactPointerEvent<HTMLDivElement>,
    overlay: HTMLDivElement,
    startPt: Point2D,
    activeColor: string,
    isSecondary: boolean,
    c: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
  ) => {
    onCommitSnapshot()
    let prevPt = startPt
    const strokeSeed = (strokeSeedRef.current += 1)
    const img = ctx.getImageData(0, 0, c.width, c.height)
    const paintSegment = (from: Point2D, to: Point2D) => {
      let rasterDirty = false
      routeCrossBoundarySegment({
        tool,
        from,
        to,
        activeColor,
        bgColor,
        fgColor,
        isSecondary,
        brushHead,
        eraserSize,
        airbrushSize,
        lineWidth,
        strokeSeed,
        drawOnShapes,
        shapes,
        view: viewContext,
        rasterData: img.data,
        rasterW: c.width,
        rasterH: c.height,
        inkStore: inkStoreRef.current,
        markShapeDirty: markShapeInkDirty,
        markRasterDirty: () => { rasterDirty = true },
      })
      if (rasterDirty) {
        ctx.putImageData(img, 0, 0)
        syncRaster()
      }
    }
    paintSegment(startPt, startPt)
    if (tool === 'airbrush') {
      airbrushTimerRef.current = window.setInterval(() => {
        paintSegment(prevPt, prevPt)
      }, 45)
    }
    const press = followPress(event.nativeEvent, {
      move: (mv) => {
        const nextPt = clientToDoc(mv.clientX, mv.clientY)
        paintSegment(prevPt, nextPt)
        prevPt = nextPt
        onCursorInfo(nextPt, null)
      },
      end: () => {
        activePressRef.current = null
        if (airbrushTimerRef.current !== null) {
          window.clearInterval(airbrushTimerRef.current)
          airbrushTimerRef.current = null
        }
      },
    })
    press.capture(overlay)
    activePressRef.current = press
  }

  const startLineGesture = (
    event: ReactPointerEvent<HTMLDivElement>,
    overlay: HTMLDivElement,
    startPt: Point2D,
    activeColor: string,
    c: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
  ) => {
    const press = followPress(event.nativeEvent, {
      move: (mv) => {
        const p1 = constrainLine(startPt, clientToDoc(mv.clientX, mv.clientY), mv.shiftKey)
        setLinePreview({ p0: startPt, p1, color: activeColor })
        onCursorInfo(p1, { x: Math.abs(p1.x - startPt.x), y: Math.abs(p1.y - startPt.y) })
      },
      end: (rel) => {
        activePressRef.current = null
        setLinePreview(null)
        if (!rel) return
        const endPt = constrainLine(startPt, clientToDoc(rel.clientX, rel.clientY), rel.shiftKey)
        onCommitSnapshot()
        const img = ctx.getImageData(0, 0, c.width, c.height)
        let rasterDirty = false
        routeCrossBoundarySegment({
          tool: 'line',
          from: startPt,
          to: endPt,
          activeColor,
          bgColor,
          fgColor,
          isSecondary: false,
          brushHead,
          eraserSize,
          airbrushSize,
          lineWidth,
          strokeSeed: (strokeSeedRef.current += 1),
          drawOnShapes,
          shapes,
          view: viewContext,
          rasterData: img.data,
          rasterW: c.width,
          rasterH: c.height,
          inkStore: inkStoreRef.current,
          markShapeDirty: markShapeInkDirty,
          markRasterDirty: () => { rasterDirty = true },
        })
        if (rasterDirty) {
          ctx.putImageData(img, 0, 0)
          syncRaster()
        }
      },
    })
    press.capture(overlay)
    activePressRef.current = press
  }

  const handleInstantClick = (startPt: Point2D, activeColor: string, isSecondary: boolean, c: HTMLCanvasElement, ctx: CanvasRenderingContext2D): boolean => {
    if (tool === 'magnifier') {
      onZoomStep(isSecondary ? -1 : 1)
      return true
    }
    if (tool === 'eyedropper') {
      const hitShape = findTopShapeAt(startPt)
      if (hitShape) onPickShapeStyle(hitShape)
      else {
        const img = ctx.getImageData(0, 0, c.width, c.height)
        const hex = samplePixelHex(img.data, c.width, c.height, startPt.x, startPt.y)
        if (hex) onPickColor(hex, isSecondary)
      }
      return true
    }
    if (tool === 'fill') {
      const hitShape = findTopShapeAt(startPt)
      onCommitSnapshot()
      if (hitShape) onUpdateShape(hitShape.id, isSecondary ? { rimColor: activeColor } : { color: activeColor }, false)
      else {
        const img = ctx.getImageData(0, 0, c.width, c.height)
        if (floodFill(img.data, c.width, c.height, startPt.x, startPt.y, activeColor)) {
          ctx.putImageData(img, 0, 0)
          syncRaster()
        }
      }
      return true
    }
    return false
  }

  const dispatchRasterTool = (
    event: ReactPointerEvent<HTMLDivElement>,
    overlay: HTMLDivElement,
    startPt: Point2D,
    activeColor: string,
    isSecondary: boolean,
    c: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
  ) => {
    if (handleInstantClick(startPt, activeColor, isSecondary, c, ctx)) return
    if (tool === 'curve') return startCurveGesture(event, overlay, startPt, activeColor, c, ctx)
    if (tool === 'free-select') return startLassoGesture(event, overlay, startPt, c, ctx)
    if (tool === 'line') return startLineGesture(event, overlay, startPt, activeColor, c, ctx)
    startFreehandGesture(event, overlay, startPt, activeColor, isSecondary, c, ctx)
  }


  return { startSelectGesture, startShapeGesture, dispatchRasterTool }
}
