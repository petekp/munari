import { useEffect } from 'react'
// Paint doc ops — canvas resize, text stamping, layer reordering, and shortcut dispatch.

import type { PaintShape, TextDraft } from './paintTypes'

export function reorderShapes(
  shapes: readonly PaintShape[],
  targetId: string,
  action: 'front' | 'up' | 'down' | 'back',
): readonly PaintShape[] {
  const idx = shapes.findIndex((s) => s.id === targetId)
  if (idx < 0) return shapes
  const copy = [...shapes]
  const [item] = copy.splice(idx, 1)
  if (!item) return shapes
  if (action === 'front') copy.push(item)
  else if (action === 'back') copy.unshift(item)
  else if (action === 'up') copy.splice(Math.min(copy.length, idx + 1), 0, item)
  else copy.splice(Math.max(0, idx - 1), 0, item)
  return copy
}

export function resizeCanvasBuffer(
  c: HTMLCanvasElement,
  nextW: number,
  nextH: number,
  bgColor: string,
): void {
  const snap = document.createElement('canvas')
  snap.width = c.width
  snap.height = c.height
  const sctx = snap.getContext('2d')
  sctx?.drawImage(c, 0, 0)
  c.width = nextW
  c.height = nextH
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  ctx.fillStyle = bgColor
  ctx.fillRect(0, 0, nextW, nextH)
  ctx.drawImage(snap, 0, 0)
}

export function drawTextDraft(ctx: CanvasRenderingContext2D, draft: TextDraft): void {
  ctx.save()
  ctx.font = `${draft.italic ? 'italic' : 'normal'} ${draft.bold ? 'bold' : 'normal'} ${draft.fontSize}px ${draft.fontFamily}`
  ctx.fillStyle = draft.color
  ctx.textBaseline = 'top'
  draft.value.split('\n').forEach((line, i) => {
    ctx.fillText(line, draft.x, draft.y + i * draft.fontSize * 1.2)
  })
  ctx.restore()
}

export function makePlaqueShape(
  base: PaintShape,
  draft: TextDraft,
  docWidth: number,
  color: string,
  rimColor: string,
): PaintShape {
  const lines = draft.value.split('\n')
  const estW = Math.max(120, Math.min(docWidth - 20, Math.max(...lines.map((l) => l.length)) * draft.fontSize * 0.62 + 36))
  const estH = Math.max(54, lines.length * draft.fontSize * 1.35 + 24)
  return {
    ...base,
    width: Math.round(estW),
    height: Math.round(estH),
    fillMode: 'solid',
    color,
    rimColor,
    text: draft.value,
    fontFamily: draft.fontFamily,
    fontSize: draft.fontSize,
    fontBold: draft.bold,
    fontItalic: draft.italic,
  }
}

export function modShortcutAction(
  key: string,
  shift: boolean,
  deps: {
    readonly undo: () => void
    readonly redo: () => void
    readonly copySelected: () => void
    readonly cutSelected: () => void
    readonly pasteClipboard: () => void
    readonly exportPng: () => Promise<void>
    readonly toggleGrid: () => void
    readonly invertColors: () => void
    readonly openAttributes: () => void
  },
): (() => void) | null {
  if (key === 'z') return shift ? deps.redo : deps.undo
  if (key === 'y') return deps.redo
  if (key === 'c') return deps.copySelected
  if (key === 'x') return deps.cutSelected
  if (key === 'v') return deps.pasteClipboard
  if (key === 's') return () => { void deps.exportPng() }
  if (key === 'g') return deps.toggleGrid
  if (key === 'i') return deps.invertColors
  if (key === 'e') return deps.openAttributes
  return null
}

export function nudgeDeltaForKey(key: string): readonly [number, number] | null {
  if (key === 'arrowleft') return [-1, 0]
  if (key === 'arrowright') return [1, 0]
  if (key === 'arrowup') return [0, -1]
  if (key === 'arrowdown') return [0, 1]
  return null
}


export function usePaintKeyboard(deps: {
  readonly undo: () => void
  readonly redo: () => void
  readonly copySelected: () => void
  readonly cutSelected: () => void
  readonly pasteClipboard: () => void
  readonly exportPng: () => Promise<void>
  readonly toggleGrid: () => void
  readonly invertColors: () => void
  readonly openAttributes: () => void
  readonly selectedShapeId: string | null
  readonly hasSelection: boolean
  readonly deleteSelected: () => void
  readonly clearSelection: () => void
  readonly clearTransient: () => void
  readonly dismissDialog?: () => void
  readonly nudgeShape: (dx: number, dy: number) => void
  readonly suspended?: boolean
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      if (deps.suspended) {
        if (key === 'escape') deps.dismissDialog?.()
        return
      }
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return
      if (event.metaKey || event.ctrlKey) {
        const fn = modShortcutAction(key, event.shiftKey, deps)
        if (!fn) return
        event.preventDefault()
        fn()
        return
      }
      if (key === 'delete' || key === 'backspace') {
        if (deps.selectedShapeId) deps.deleteSelected()
        else if (deps.hasSelection) deps.clearSelection()
        return
      }
      if (key === 'escape') {
        deps.clearTransient()
        return
      }
      const delta = nudgeDeltaForKey(key)
      if (deps.selectedShapeId && delta) {
        event.preventDefault()
        const step = event.shiftKey ? 10 : 1
        deps.nudgeShape(delta[0] * step, delta[1] * step)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deps])
}
