// Lost press — says that the page may never hear the release of a press that
// is down, and gives the canvas the start of a press the browser leaves out.
//
// The law: a press ends when the window loses focus or the page is hidden.
// The release can then land in another window or tab, and no pointer event
// reports it.
//
// The fault: the /gpu gate listened only for pointercancel, which Chrome does
// not send here. After a tab switch during a mouse press, the content kept
// `data-active`, the canvas took every pointer event on the page, and the next
// click on a page control reached nobody (Chrome 159 on the M2, 2026-12-23).
//
// Safari sends no `pointerdown` for the press after a list closes, on a select in
// the scene or on the page. It sends a `pointermove` that names the button, then
// `mousedown` (platform.md #57). A press on the scene then did nothing (measured
// 2026-12-24, Safari 27.3.1). The canvas gets the `pointerdown` from here.
//
// A move with no button held does not end a press. Safari sends one 1 to 9 ms
// before the `pointerup` of a fast click, and ending the press there lost 24 of 100
// clicks (measured 2026-12-24, Safari 27.3.1).
//
// Ownership: each caller cancels its own presses. Both bindings' relays and the
// native rig (nativeRoute.ts) listen through this. On three.js the host bridge
// names its canvas, and on /gpu the pointer gate does. A press that opens a list
// ends where it opens it (selectUnderMouse.ts).

import { resend } from './relay'

let newest: Event | null = null
let isStart = false
let hasMovedReleased = false

/** The `buttons` value of each `button` held alone (Pointer Events). */
const ALONE = [1, 4, 2, 8, 16]

/**
 * Whether a press starts with this event: a `pointerdown`, or the `pointermove`
 * Safari sends in its place. Such a move names a button, after a move with none
 * held. A second button names one too, but `buttons` then holds the first as well.
 * Every listener on the way may ask about the same event.
 */
export function startsPress(event: MouseEvent): boolean {
  if (event === newest) return isStart
  const isMouse = event.isTrusted && event instanceof PointerEvent && event.pointerType === 'mouse'
  if (!isMouse) return event.type === 'pointerdown'
  const isMove = event.type === 'pointermove'
  const namesButton = event.button !== -1
  const holdsNoOther = event.buttons === 0 || event.buttons === ALONE[event.button]
  newest = event
  isStart = event.type === 'pointerdown' || (isMove && namesButton && holdsNoOther && hasMovedReleased)
  if (isStart) hasMovedReleased = false
  else if (isMove && !namesButton && event.buttons === 0) hasMovedReleased = true
  return isStart
}

/**
 * Calls `lost` when `doc`'s window loses focus or its page is hidden, until the
 * returned function is called. `canvas` gets the `pointerdown` the browser leaves
 * out of a press on it, before a document listener added later hears the move that
 * stands for it. Only one caller may name a canvas.
 */
export function onPressLost(lost: () => void, doc: Document = document, canvas?: HTMLCanvasElement): () => void {
  const listening = new AbortController()
  const { signal } = listening
  const view = doc.defaultView
  view?.addEventListener('blur', lost, { signal })
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') lost()
  }, { signal })
  if (!canvas) return () => listening.abort()
  view?.addEventListener('pointerdown', startsPress, { capture: true, signal })
  view?.addEventListener('pointermove', startsPress, { capture: true, signal })
  doc.addEventListener('pointermove', (event) => {
    if (event.target === canvas && startsPress(event)) resend(canvas, new PointerEvent('pointerdown', event))
  }, { capture: true, signal })
  return () => listening.abort()
}
