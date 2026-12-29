// Selection stroke — a finger chooses words by moving sideways over them, like a highlighter.
//
// The law: iOS paints its own highlight, handles and menu over any text a finger
// can select, whatever `::selection` and `caret-color` say (iOS 27.2 Simulator,
// 2026-12-29). So a finger makes no browser selection here. This module keeps a
// Range instead, and the prose is not selectable while a finger is in use. A
// mouse, a trackpad or a key makes it selectable again before the browser acts.
// Only one of the two selections exists at a time.
//
// Ownership: this module turns touches into a Range. Selection.tsx draws it.

import { FINGER_TRAVEL_PX } from '../../lib/fingerTravel'

/** A touch this soon after a scroll event stops a page that still glides, and is no tap. A chosen value, not a measured one. */
const GLIDE_MS = 100

interface Point {
  readonly x: number
  readonly y: number
}

const words = new Intl.Segmenter('en', { granularity: 'word' })

/** The word at a point, or the one before it when the point is on a space or a mark. */
function wordAt({ x, y }: Point, prose: HTMLElement): Range | null {
  const caret = document.caretRangeFromPoint(x, y)
  const node = caret?.startContainer
  if (!caret || !(node instanceof Text) || !prose.contains(node)) return null
  let found: Intl.SegmentData | null = null
  for (const segment of words.segment(node.data)) {
    if (segment.index > caret.startOffset) break
    if (segment.isWordLike) found = segment
  }
  if (!found) return null
  const range = document.createRange()
  range.setStart(node, found.index)
  range.setEnd(node, found.index + found.segment.length)
  return range
}

function rangeOver(a: Range, b: Range): Range {
  const range = a.cloneRange()
  if (b.compareBoundaryPoints(Range.START_TO_START, a) < 0) range.setStart(b.startContainer, b.startOffset)
  if (b.compareBoundaryPoints(Range.END_TO_END, a) > 0) range.setEnd(b.endContainer, b.endOffset)
  return range
}

function travel(from: Point, touch: Touch) {
  return { across: Math.abs(touch.clientX - from.x), along: Math.abs(touch.clientY - from.y) }
}

/** Follows fingers on `prose`, and tells `change` about every new Range. The answer stops it. */
export function followStrokes(prose: HTMLElement, change: (range: Range | null) => void): () => void {
  // Firefox names this call differently. A finger there selects as the browser does.
  if (!('caretRangeFromPoint' in document)) return () => {}
  const listening = new AbortController()
  const { signal } = listening
  let chosen: Range | null = null
  let press: Point | null = null
  let firstWord: Range | null = null
  let scrolledAt = -Infinity

  const setFingerInUse = (inUse: boolean) => prose.toggleAttribute('data-finger', inUse)
  const choose = (range: Range | null) => {
    chosen = range
    if (range) document.getSelection()?.removeAllRanges()
    change(range)
  }
  const letGo = () => {
    press = null
    firstWord = null
  }
  const tap = (event: TouchEvent, at: Point) => {
    const selection = document.getSelection()
    const hasBrowserSelection = selection !== null && !selection.isCollapsed
    if (chosen || hasBrowserSelection) {
      selection?.removeAllRanges()
      choose(null)
      return
    }
    const isOnProse = event.target instanceof Node && prose.contains(event.target)
    if (isOnProse) choose(wordAt(at, prose))
  }

  document.addEventListener('touchstart', (event) => {
    setFingerInUse(true)
    letGo()
    const touch = event.touches[0]
    const stopsGlide = event.timeStamp - scrolledAt < GLIDE_MS
    if (touch && event.touches.length === 1 && !stopsGlide) press = { x: touch.clientX, y: touch.clientY }
  }, { capture: true, passive: true, signal })
  prose.addEventListener('touchmove', (event) => {
    const touch = event.touches[0]
    if (!touch || !press) return
    if (!event.cancelable) {
      letGo()
      return
    }
    if (!firstWord) {
      const { across, along } = travel(press, touch)
      if (Math.hypot(across, along) <= FINGER_TRAVEL_PX) return
      firstWord = across > along ? wordAt(press, prose) : null
      if (!firstWord) {
        letGo()
        return
      }
    }
    event.preventDefault()
    const word = wordAt({ x: touch.clientX, y: touch.clientY }, prose)
    if (word) choose(rangeOver(firstWord, word))
  }, { passive: false, signal })
  document.addEventListener('touchend', (event) => {
    const touch = event.changedTouches[0]
    if (touch && press && !firstWord) {
      const { across, along } = travel(press, touch)
      if (Math.hypot(across, along) <= FINGER_TRAVEL_PX) tap(event, press)
    }
    letGo()
  }, { passive: true, signal })
  document.addEventListener('touchcancel', letGo, { signal })
  document.addEventListener('scroll', (event) => { scrolledAt = event.timeStamp }, { capture: true, passive: true, signal })

  const leaveFinger = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') setFingerInUse(false)
  }
  document.addEventListener('pointerover', leaveFinger, { capture: true, passive: true, signal })
  document.addEventListener('pointerdown', (event) => {
    leaveFinger(event)
    if (event.pointerType !== 'touch' && chosen) choose(null)
  }, { capture: true, passive: true, signal })
  document.addEventListener('keydown', () => setFingerInUse(false), { capture: true, passive: true, signal })
  document.addEventListener('selectionchange', () => {
    const isCollapsed = document.getSelection()?.isCollapsed ?? true
    if (chosen && !isCollapsed) choose(null)
  }, { signal })

  setFingerInUse(window.matchMedia('(pointer: coarse)').matches)
  return () => {
    listening.abort()
    setFingerInUse(false)
  }
}
