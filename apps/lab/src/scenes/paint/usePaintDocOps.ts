// Paint doc actions — raster transforms, flattening, clear, text commit, and clipboard callbacks.

import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { drawTextDraft, makePlaqueShape, resizeCanvasBuffer } from './paintDocOps'
import { getMaterialEntry } from './paintMaterials'
import { flattenShapeToCanvas, flipPixelData, invertPixelData, rotatePixelData, stretchSkewCanvas } from './paintRaster'
import type { PaintStageHandle } from './PaintStage'
import type { MaterialPresetId, PaintClipboard, PaintShape, SelectionBuffer, ShapeKind, TextDraft, ToolId } from './paintTypes'

export interface UsePaintDocOpsArgs {
  readonly stageRef: RefObject<PaintStageHandle | null>
  readonly bgColor: string
  readonly fgColor: string
  readonly docWidth: number
  readonly activeMaterial: MaterialPresetId
  readonly shapes: readonly PaintShape[]
  readonly selectedShape: PaintShape | null
  readonly selection: SelectionBuffer | null
  readonly clipboard: PaintClipboard | null
  readonly commitSnapshot: () => void
  readonly addShape: (s: PaintShape) => void
  readonly createDraftShape: (x: number, y: number, w: number, h: number, kind: ShapeKind) => PaintShape
  readonly handleLayerAction: (a: 'delete') => void
  readonly nextShapeId: () => string
  readonly setDocWidth: Dispatch<SetStateAction<number>>
  readonly setDocHeight: Dispatch<SetStateAction<number>>
  readonly setShapes: Dispatch<SetStateAction<readonly PaintShape[]>>
  readonly setSelectedShapeId: Dispatch<SetStateAction<string | null>>
  readonly setSelection: Dispatch<SetStateAction<SelectionBuffer | null>>
  readonly setTextDraft: Dispatch<SetStateAction<TextDraft | null>>
  readonly setClipboard: Dispatch<SetStateAction<PaintClipboard | null>>
  readonly setTool: Dispatch<SetStateAction<ToolId>>
}

export function usePaintDocOps(a: UsePaintDocOpsArgs) {
  const {
    stageRef, bgColor, fgColor, docWidth, activeMaterial, shapes, selectedShape, selection, clipboard,
    commitSnapshot, addShape, createDraftShape, handleLayerAction, nextShapeId,
    setDocWidth, setDocHeight, setShapes, setSelectedShapeId, setSelection, setTextDraft, setClipboard, setTool,
  } = a

  const flattenAll = useCallback(() => {
    if (shapes.length === 0) return
    commitSnapshot()
    const c = stageRef.current?.getCanvas()
    const ctx = c?.getContext('2d', { willReadFrequently: true })
    if (ctx) {
      for (const s of shapes) flattenShapeToCanvas(ctx, s, stageRef.current?.getShapeInkCanvas(s.id))
      stageRef.current?.syncRaster()
    }
    stageRef.current?.clearAllShapeInks()
    setShapes([])
    setSelectedShapeId(null)
  }, [shapes, commitSnapshot, stageRef, setShapes, setSelectedShapeId])

  const clearCanvas = useCallback(() => {
    commitSnapshot()
    const c = stageRef.current?.getCanvas()
    const ctx = c?.getContext('2d', { willReadFrequently: true })
    if (c && ctx) {
      ctx.fillStyle = bgColor
      ctx.fillRect(0, 0, c.width, c.height)
      stageRef.current?.syncRaster()
    }
    stageRef.current?.clearAllShapeInks()
    setShapes([])
    setSelectedShapeId(null)
    setSelection(null)
    setTextDraft(null)
  }, [commitSnapshot, bgColor, stageRef, setShapes, setSelectedShapeId, setSelection, setTextDraft])

  const resizeDoc = useCallback(
    (nextW: number, nextH: number) => {
      commitSnapshot()
      const c = stageRef.current?.getCanvas()
      if (!c) return
      resizeCanvasBuffer(c, nextW, nextH, bgColor)
      setDocWidth(nextW)
      setDocHeight(nextH)
      stageRef.current?.syncRaster()
    },
    [commitSnapshot, bgColor, stageRef, setDocWidth, setDocHeight],
  )

  const applyFlipRotate = useCallback(
    (op: 'flip-h' | 'flip-v' | 'rot-90' | 'rot-180' | 'rot-270') => {
      const img = stageRef.current?.getImageData()
      if (!img) return
      commitSnapshot()
      if (op === 'flip-h' || op === 'flip-v') {
        const flipped = flipPixelData(img.data, img.width, img.height, op === 'flip-h' ? 'horizontal' : 'vertical')
        stageRef.current?.putImageData(img.width, img.height, flipped)
        setShapes((cur) =>
          cur.map((s) =>
            op === 'flip-h'
              ? { ...s, x: img.width - s.x - s.width, rotation: -s.rotation }
              : { ...s, y: img.height - s.y - s.height, rotation: -s.rotation },
          ),
        )
        return
      }
      const deg = op === 'rot-90' ? 90 : op === 'rot-180' ? 180 : 270
      const rot = rotatePixelData(img.data, img.width, img.height, deg)
      setDocWidth(rot.width)
      setDocHeight(rot.height)
      stageRef.current?.putImageData(rot.width, rot.height, rot.pixels)
    },
    [commitSnapshot, stageRef, setShapes, setDocWidth, setDocHeight],
  )

  const applyStretchSkew = useCallback(
    (sx: number, sy: number, kx: number, ky: number) => {
      const c = stageRef.current?.getCanvas()
      if (!c) return
      commitSnapshot()
      const stretched = stretchSkewCanvas(c, sx, sy, kx, ky, bgColor)
      c.width = stretched.width
      c.height = stretched.height
      const ctx = c.getContext('2d', { willReadFrequently: true })
      ctx?.drawImage(stretched, 0, 0)
      setDocWidth(stretched.width)
      setDocHeight(stretched.height)
      stageRef.current?.syncRaster()
    },
    [commitSnapshot, bgColor, stageRef, setDocWidth, setDocHeight],
  )

  const invertColors = useCallback(() => {
    const img = stageRef.current?.getImageData()
    if (!img) return
    commitSnapshot()
    invertPixelData(img.data)
    stageRef.current?.putImageData(img.width, img.height, img.data)
  }, [commitSnapshot, stageRef])

  const commitTextToPixels = useCallback(
    (draft: TextDraft) => {
      if (!draft.value.trim()) {
        setTextDraft(null)
        return
      }
      commitSnapshot()
      const c = stageRef.current?.getCanvas()
      const ctx = c?.getContext('2d', { willReadFrequently: true })
      if (ctx) {
        drawTextDraft(ctx, draft)
        stageRef.current?.syncRaster()
      }
      setTextDraft(null)
    },
    [commitSnapshot, stageRef, setTextDraft],
  )

  const commitTextToPlaque = useCallback(
    (draft: TextDraft) => {
      if (!draft.value.trim()) {
        setTextDraft(null)
        return
      }
      commitSnapshot()
      const color = activeMaterial === 'glass-clear' || activeMaterial === 'glass-crystal' ? fgColor : getMaterialEntry(activeMaterial).defaultColor
      const rimColor = getMaterialEntry(activeMaterial).isGlass ? '#0f172a' : '#ffffff'
      addShape(makePlaqueShape(createDraftShape(draft.x, draft.y, 120, 54, 'rounded-rect'), draft, docWidth, color, rimColor))
      setTextDraft(null)
    },
    [commitSnapshot, addShape, createDraftShape, docWidth, activeMaterial, fgColor, setTextDraft],
  )

  const copySelected = useCallback(() => {
    if (selectedShape) {
      setClipboard({ kind: 'shape', shape: selectedShape })
    } else if (selection) {
      setClipboard({ kind: 'pixels', selection })
    }
  }, [selectedShape, selection, setClipboard])

  const cutSelected = useCallback(() => {
    if (selectedShape) {
      setClipboard({ kind: 'shape', shape: selectedShape })
      handleLayerAction('delete')
    } else if (selection) {
      setClipboard({ kind: 'pixels', selection })
      setSelection(null)
    }
  }, [selectedShape, selection, handleLayerAction, setClipboard, setSelection])

  const pasteClipboard = useCallback(() => {
    if (!clipboard) return
    commitSnapshot()
    if (clipboard.kind === 'shape' && clipboard.shape) {
      const next: PaintShape = { ...clipboard.shape, id: nextShapeId(), x: clipboard.shape.x + 22, y: clipboard.shape.y + 22 }
      stageRef.current?.cloneShapeInk(clipboard.shape.id, next.id)
      addShape(next)
    } else if (clipboard.kind === 'pixels' && clipboard.selection) {
      setSelection({ ...clipboard.selection, x: 18, y: 18 })
      setTool('select')
    }
  }, [clipboard, commitSnapshot, addShape, stageRef, nextShapeId, setSelection, setTool])

  return { flattenAll, clearCanvas, resizeDoc, applyFlipRotate, applyStretchSkew, invertColors, commitTextToPixels, commitTextToPlaque, copySelected, cutSelected, pasteClipboard }
}
