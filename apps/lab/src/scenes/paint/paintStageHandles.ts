// Paint stage handles — followPress handlers for moving, resizing, rotating
// shapes, dragging selections, moving the studio lamp, and resizing the document.

import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import { followPress, type FollowedPress } from '@petepetrash/munari/gpu'
import { MAX_DOC_SIZE, MIN_DOC_SIZE, type PaintShape, type Point2D, type SelectionBuffer } from './paintTypes'

export interface PaintHandleCtx {
  readonly zoom: number
  readonly docWidth: number
  readonly docHeight: number
  readonly overlayRef: RefObject<HTMLDivElement | null>
  readonly activePressRef: RefObject<FollowedPress | null>
  readonly selection: SelectionBuffer | null
  readonly commitSelectionToRaster: (sel: SelectionBuffer) => void
  readonly onCommitSnapshot: () => void
  readonly onUpdateShape: (id: string, patch: Partial<PaintShape>, recordHistory?: boolean) => void
  readonly onSetSelection: (sel: SelectionBuffer | null) => void
  readonly onMoveLamp: (nx: number, ny: number) => void
  readonly onResizeDoc: (w: number, h: number) => void
  readonly onSetDocResizePreview: (size: { readonly w: number; readonly h: number } | null) => void
  readonly onCursorInfo: (pos: Point2D | null, size: Point2D | null) => void
}

export function createHandleHandlers(h: PaintHandleCtx) {
  const {
    zoom,
    docWidth,
    docHeight,
    overlayRef,
    activePressRef,
    selection,
    commitSelectionToRaster,
    onCommitSnapshot,
    onUpdateShape,
    onSetSelection,
    onMoveLamp,
    onResizeDoc,
    onSetDocResizePreview,
    onCursorInfo
  } = h

  const beginMoveShape = (event: ReactPointerEvent<HTMLElement>, shape: PaintShape) => {
    event.stopPropagation()
    const overlay = overlayRef.current
    if (!overlay) return
    const originClientX = event.clientX
    const originClientY = event.clientY
    const startX = shape.x
    const startY = shape.y
    let moved = false
    onCommitSnapshot()
    const press = followPress(event.nativeEvent, {
      move: (mv) => {
        moved = true
        const nx = startX + (mv.clientX - originClientX) / zoom
        const ny = startY + (mv.clientY - originClientY) / zoom
        onUpdateShape(shape.id, { x: Math.round(nx), y: Math.round(ny) }, false)
        onCursorInfo({ x: Math.round(nx), y: Math.round(ny) }, { x: shape.width, y: shape.height })
      },
      end: () => {
        activePressRef.current = null
        if (!moved) return
      },
    })
    press.capture(overlay)
    activePressRef.current = press
  }

  const beginResizeShape = (event: ReactPointerEvent<HTMLDivElement>, shape: PaintShape, handle: string) => {
    event.stopPropagation()
    event.preventDefault()
    const ox = event.clientX
    const oy = event.clientY
    const start = { x: shape.x, y: shape.y, w: shape.width, h: shape.height }
    onCommitSnapshot()
    const press = followPress(event.nativeEvent, {
      move: (mv) => {
        const dx = (mv.clientX - ox) / zoom
        const dy = (mv.clientY - oy) / zoom
        let { x, y, w, h } = start
        if (handle.includes('e')) w = Math.max(12, start.w + dx)
        if (handle.includes('s')) h = Math.max(12, start.h + dy)
        if (handle.includes('w')) {
          const nw = Math.max(12, start.w - dx)
          x = start.x + (start.w - nw)
          w = nw
        }
        if (handle.includes('n')) {
          const nh = Math.max(12, start.h - dy)
          y = start.y + (start.h - nh)
          h = nh
        }
        onUpdateShape(shape.id, { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) }, false)
        onCursorInfo({ x: Math.round(x), y: Math.round(y) }, { x: Math.round(w), y: Math.round(h) })
      },
      end: () => {
        activePressRef.current = null
      },
    })
    press.capture(event.currentTarget)
    activePressRef.current = press
  }

  const beginRotateShape = (event: ReactPointerEvent<HTMLDivElement>, shape: PaintShape) => {
    event.stopPropagation()
    event.preventDefault()
    const rect = overlayRef.current?.getBoundingClientRect()
    if (!rect) return
    const cx = rect.left + (shape.x + shape.width * 0.5) * zoom
    const cy = rect.top + (shape.y + shape.height * 0.5) * zoom
    onCommitSnapshot()
    const press = followPress(event.nativeEvent, {
      move: (mv) => {
        let angle = Math.atan2(mv.clientY - cy, mv.clientX - cx) + Math.PI / 2
        if (mv.shiftKey) angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12)
        onUpdateShape(shape.id, { rotation: angle }, false)
      },
      end: () => {
        activePressRef.current = null
      },
    })
    press.capture(event.currentTarget)
    activePressRef.current = press
  }

  const beginDragSelection = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation()
    event.preventDefault()
    if (!selection) return
    const ox = event.clientX
    const oy = event.clientY
    const sx = selection.x
    const sy = selection.y
    const press = followPress(event.nativeEvent, {
      move: (mv) => {
        const nx = Math.round(sx + (mv.clientX - ox) / zoom)
        const ny = Math.round(sy + (mv.clientY - oy) / zoom)
        const nextSel = { ...selection, x: nx, y: ny }
        onSetSelection(nextSel)
        if (mv.shiftKey) commitSelectionToRaster(nextSel)
      },
      end: () => {
        activePressRef.current = null
      },
    })
    press.capture(event.currentTarget)
    activePressRef.current = press
  }

  const beginDragLamp = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation()
    event.preventDefault()
    const press = followPress(event.nativeEvent, {
      move: (mv) => {
        const rect = overlayRef.current?.getBoundingClientRect()
        if (!rect || rect.width === 0 || rect.height === 0) return
        const nx = Math.max(-0.4, Math.min(1.4, (mv.clientX - rect.left) / rect.width))
        const ny = Math.max(-0.4, Math.min(1.4, (mv.clientY - rect.top) / rect.height))
        onMoveLamp(nx, ny)
      },
      end: () => {
        activePressRef.current = null
      },
    })
    press.capture(event.currentTarget)
    activePressRef.current = press
  }

  const beginDocResize = (event: ReactPointerEvent<HTMLDivElement>, mode: 'e' | 's' | 'se') => {
    event.stopPropagation()
    event.preventDefault()
    const ox = event.clientX
    const oy = event.clientY
    const sw = docWidth
    const sh = docHeight
    let latestW = sw
    let latestH = sh
    const press = followPress(event.nativeEvent, {
      move: (mv) => {
        latestW = mode === 's' ? sw : Math.max(MIN_DOC_SIZE, Math.min(MAX_DOC_SIZE, Math.round(sw + (mv.clientX - ox) / zoom)))
        latestH = mode === 'e' ? sh : Math.max(MIN_DOC_SIZE, Math.min(MAX_DOC_SIZE, Math.round(sh + (mv.clientY - oy) / zoom)))
        onSetDocResizePreview({ w: latestW, h: latestH })
        onCursorInfo(null, { x: latestW, y: latestH })
      },
      end: (rel) => {
        activePressRef.current = null
        onSetDocResizePreview(null)
        if (rel && (latestW !== sw || latestH !== sh)) {
          onResizeDoc(latestW, latestH)
        }
      },
    })
    press.capture(event.currentTarget)
    activePressRef.current = press
  }


  return { beginMoveShape, beginResizeShape, beginRotateShape, beginDragSelection, beginDragLamp, beginDocResize }
}
