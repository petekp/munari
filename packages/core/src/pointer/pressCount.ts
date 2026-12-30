// Press count — how many presses in a row a press makes: the `detail` of its
// mouse events, and what a second or third press selects.
//
// The law: the count belongs to the pointer and its place on the screen, not to
// what is under it. Chrome counts a second press on another element as 2, and
// sends that element the `dblclick` (measured 2026-12-22, Chrome 159). Every
// real press on the page is therefore counted, relayed or not, so a Surface that
// lifts between two presses still gets a double click.
//
// Ownership: trackPointerPlace reports each real press, move and release here.
// pointerMirror.ts takes the count for a relayed press. It cannot read the
// browser's own count, because `/gpu` gets no real `mousedown` (decisions.md #132).

// Chrome on Linux uses 500 ms and 2 px. macOS and Windows keep their limits, which
// a user can change, from the page. The wider 5 px errs towards a double click there.
const REPEAT_WITHIN_MS = 500
const REPEAT_WITHIN_PX = 5

// Chrome's limits for taps, found by timed taps on 2026-12-22 (Chrome 159). The time
// runs from the last release. A finger that slides is no tap, and the count starts
// again after three.
const TAP_REPEAT_WITHIN_MS = 400
const TAP_REPEAT_WITHIN_PX = 20
export const TAP_SLIDES_WITHIN_PX = 15
const TAPS_COUNTED = 3

interface CountedPress {
  readonly pointerId: number
  readonly button: number
  readonly touch: boolean
  readonly x: number
  readonly y: number
  readonly downAt: number
  readonly count: number
  /** Null while the press is held, and for good when it was cancelled or its finger slid. */
  upAt: number | null
  hasSlid: boolean
  isHeld: boolean
  /** Whether a relayed press may still take the count: once, and before the release. */
  isOpen: boolean
}

let last: CountedPress | null = null

function repeats(previous: CountedPress, { button, pointerType, screenX, screenY, timeStamp }: PointerEvent): boolean {
  const touch = pointerType === 'touch'
  if (previous.button !== button || previous.touch !== touch) return false
  const distance = Math.hypot(screenX - previous.x, screenY - previous.y)
  if (!touch) return timeStamp - previous.downAt <= REPEAT_WITHIN_MS && distance < REPEAT_WITHIN_PX
  return previous.upAt !== null && timeStamp - previous.upAt <= TAP_REPEAT_WITHIN_MS && distance <= TAP_REPEAT_WITHIN_PX
}

/** Counts a real press. */
export function notePress(event: PointerEvent) {
  const { pointerId, button, pointerType, screenX: x, screenY: y, timeStamp: downAt } = event
  const touch = pointerType === 'touch'
  const before = last && repeats(last, event) ? last.count : 0
  const count = (touch ? before % TAPS_COUNTED : before) + 1
  last = { pointerId, button, touch, x, y, downAt, count, upAt: null, hasSlid: false, isHeld: true, isOpen: true }
}

/** Follows a real pointer. A finger that slides away makes no tap, even if it comes back. */
export function noteMove({ pointerId, screenX, screenY }: PointerEvent) {
  if (last?.pointerId !== pointerId || last.hasSlid) return
  last.hasSlid = Math.hypot(screenX - last.x, screenY - last.y) > TAP_SLIDES_WITHIN_PX
}

/** Ends a real press. The time to the next tap runs from its release. */
export function noteEnd(event: PointerEvent) {
  if (last?.pointerId !== event.pointerId) return
  last.isOpen = false
  last.isHeld = false
  if (event.type === 'pointercancel') {
    // The browser took the finger for a scroll.
    last.hasSlid = true
    return
  }
  noteMove(event)
  if (!last.hasSlid) last.upAt = event.timeStamp
}

/** Whether the page heard the end of its latest press. False before it heard any. */
export function isLatestPressOver(): boolean {
  return last?.isHeld === false
}

/** Whether the latest press was a finger's that slid or was cancelled, so it was a swipe and no tap. */
export function latestTouchSlid(): boolean {
  return last?.touch === true && last.hasSlid
}

/** Whether a finger that slid is still down. */
export function isFingerSwiping(): boolean {
  return latestTouchSlid() && !isLatestPressOver()
}

/** The count of the real press a relayed one retells: 2 for the second press of a double click. Null when no real pointer made it. */
export function takePressCount(pointerId: number): number | null {
  if (!last?.isOpen || last.pointerId !== pointerId) return null
  last.isOpen = false
  return last.count
}
