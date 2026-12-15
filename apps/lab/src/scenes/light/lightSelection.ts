// Headline selection — native ranges supply the raised glyphs' footprint.
// Rectangles stay in page coordinates, so scrolling changes their frame without
// rebuilding the glyph field. Input selections never raise headline geometry.
// A selection raises the part of it inside the heading, wherever its ends are:
// requiring both ends inside raised nothing for a drag into the paragraph or a
// triple-click (measured 2026-12-15).
// LightLamp owns the easing and lightShadowMaterial owns the shared depth test (#50).
import { useEffect, type RefObject } from 'react'
import { lightLampRestClock } from './lightLampRest'
import { SELECTION_SLOTS } from './lightLaw'

export interface LightSelectionRect { x: number; y: number; width: number; height: number }
export interface LightSelectionState { rects: LightSelectionRect[]; target: number; amount: number; time: number }

export function advanceHeadlineSelection(selection: LightSelectionState, reduced: boolean, now: number) {
  const dt = Math.min(0.05, (now-selection.time)/1000)
  selection.time = now
  selection.amount = reduced ? selection.target : selection.amount + (selection.target-selection.amount)*(1-Math.exp(-14*dt))
  if (Math.abs(selection.amount-selection.target)<0.0001) selection.amount=selection.target
}

export function useHeadlineSelection(headingRef: RefObject<HTMLElement | null>, anchorRef: RefObject<HTMLElement | null>, selection: LightSelectionState, redraw: () => void) {
  useEffect(() => {
    const heading = headingRef.current, anchor = anchorRef.current
    if (!heading || !anchor) return
    const read = () => {
      const rects = headlineSelection(heading, anchor)
      const target = rects.length ? 1 : 0
      // The lift eases on the lamp's frame loop. A selection made without
      // pointer or key input (a script, assistive technology, the Edit menu)
      // left the clock resting and the lift stopped part way.
      if (target !== selection.target || rects.length) lightLampRestClock.wake()
      selection.target = target
      if (rects.length) selection.rects = rects
      redraw()
    }
    document.addEventListener('selectionchange', read)
    // Rectangles are in the anchor's frame: a breakpoint that moves the
    // heading inside it, without resizing the heading, moves them too.
    const observer = new ResizeObserver(read)
    observer.observe(heading)
    observer.observe(anchor)
    return () => {
      document.removeEventListener('selectionchange', read)
      observer.disconnect()
    }
  }, [headingRef,anchorRef,selection,redraw])
}

export function headlineSelection(title: HTMLElement, anchor: HTMLElement): LightSelectionRect[] {
  const selection = document.getSelection()
  if (!selection || selection.isCollapsed) return []
  const origin = anchor.getBoundingClientRect()
  const rects: LightSelectionRect[] = []
  for (let index = 0; index < selection.rangeCount; index++) {
    const range = selection.getRangeAt(index)
    for (const line of title.querySelectorAll(':scope > span')) {
      if (!range.intersectsNode(line)) continue
      const lineRects: LightSelectionRect[] = []
      const selected = document.createRange()
      selected.selectNodeContents(line)
      if (line.contains(range.startContainer)) selected.setStart(range.startContainer, range.startOffset)
      if (line.contains(range.endContainer)) selected.setEnd(range.endContainer, range.endOffset)
      const box = line.getBoundingClientRect()
      // Font selection boxes can overlap the preceding line when line-height
      // is tight. Only this line's glyphs may rise (decision #50).
      for (const rect of selected.getClientRects()) {
        const top = Math.max(rect.top,box.top)
        const bottom = Math.min(rect.bottom,box.bottom)
        if (rect.width < 1 || bottom-top < 1) continue
        lineRects.push({ x: rect.left-origin.left, y: top-origin.top, width: rect.width, height: bottom-top })
      }
      rects.push(...mergeTouching(lineRects.splice(0)))
    }
  }
  return rects.slice(0, SELECTION_SLOTS)
}

// Blink reports a fully selected inline-block twice, as its box and as its
// text, so one selected line gave up to four rectangles and a whole-headline
// selection overflowed the shader's slots. Touching rectangles on one line
// raise the same glyphs as their union.
function mergeTouching(lineRects: LightSelectionRect[]): LightSelectionRect[] {
  const merged: LightSelectionRect[] = []
  for (const rect of [...lineRects].sort((a, b) => a.x-b.x)) {
    const last = merged.at(-1)
    if (!last || rect.x > last.x+last.width+1) { merged.push({ ...rect }); continue }
    const right = Math.max(last.x+last.width, rect.x+rect.width), top = Math.min(last.y, rect.y), bottom = Math.max(last.y+last.height, rect.y+rect.height)
    Object.assign(last, { y: top, width: right-last.x, height: bottom-top })
  }
  return merged
}
