// Content press — whether a person's own press on a Surface's live content is
// still down, so the content is not moved out from under it.
//
// The law: the live root is never relocated while a trusted press that began
// on it is down. The relocation waits for the release and runs one task
// later, after the browser has dispatched the click that release produces
// (decisions.md #133).
//
// The fault: a lift moved the live root into its capture root at whatever
// moment the scene's part was published, 34 to 376 ms after the request on
// the M2. A press that spanned the move got its pointerdown and pointerup on
// the same button, one outside the capture root and one inside, and Chrome
// dispatched no click: 4 of 4 such presses lost theirs, 0 of 21 others did
// (gate:lifting-pointer held 300 ms per press, 2026-12-16). CI's slow input
// dispatch stretched the gate's own click across the move once
// (run 49880832643).
//
// A release the page never hears still ends the press: a pointermove with no
// button down, the window losing focus, or the page being hidden. A relayed
// press is untrusted and dispatches its own click, so it does not hold.
//
// Ownership: Surface.HTML decides when to move the live root; this module
// only says whether that has to wait, and calls back once it can go.

import { useCallback, useLayoutEffect, useRef } from 'react'
import { useLatest } from '../useLatest'

export interface ContentPress {
  /** Whether a press that began on the content is still down. */
  readonly pressing: () => boolean
  readonly stop: () => void
}

export function watchContentPress(root: HTMLElement, released: () => void): ContentPress {
  const doc = root.ownerDocument
  const win = doc.defaultView ?? window
  const down = new Set<number>()
  const subscriptions = new AbortController()
  const options = { capture: true, signal: subscriptions.signal }
  let afterClick = 0
  const end = (pointerId: number) => {
    if (!down.delete(pointerId) || down.size > 0) return
    win.clearTimeout(afterClick)
    afterClick = win.setTimeout(() => {
      afterClick = 0
      released()
    }, 0)
  }
  const endAll = () => {
    for (const pointerId of [...down]) end(pointerId)
  }
  doc.addEventListener('pointerdown', (e) => {
    if (e.isTrusted && e.target instanceof Node && root.contains(e.target)) down.add(e.pointerId)
  }, options)
  win.addEventListener('pointerup', (e) => end(e.pointerId), options)
  win.addEventListener('pointercancel', (e) => end(e.pointerId), options)
  doc.addEventListener('pointermove', (e) => {
    if (e.buttons === 0) end(e.pointerId)
  }, options)
  win.addEventListener('blur', endAll, options)
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') endAll()
  }, options)
  return {
    pressing: () => down.size > 0,
    stop: () => {
      subscriptions.abort()
      win.clearTimeout(afterClick)
      down.clear()
    },
  }
}

/**
 * Watches presses on `root` and calls `released` a task after the last one
 * ends. The returned function answers whether a press is down now.
 */
export function useContentPress(root: HTMLElement | null, released: () => void): () => boolean {
  const releasedRef = useLatest(released)
  const press = useRef<ContentPress | null>(null)
  useLayoutEffect(() => {
    if (!root) return
    const watched = watchContentPress(root, () => releasedRef.current())
    press.current = watched
    return () => {
      watched.stop()
      if (press.current === watched) press.current = null
    }
  }, [root, releasedRef])
  return useCallback(() => press.current?.pressing() ?? false, [])
}
