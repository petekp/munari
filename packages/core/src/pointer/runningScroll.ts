// Running scroll — whether something on the page is scrolling, for a touch that lands
// now.
//
// The law: a browser drops a tap only when the touch may have stopped a scroll. On
// Linux Chrome 159 each of 78 dropped taps landed after a `scroll` event with no
// `scrollend` yet, on the page and in a nested scroller. Five of 144 taps that
// clicked landed there too (2026-12-23). When a touch stops a flick, its
// `pointerdown` comes first, then the last `scroll`, then `scrollend`.
//
// The fault: when every touch waited for the browser's click, iOS lost the first of
// two quick taps on different controls (2 of 16), and each tap clicked 45 ms late.
//
// Ownership: trackPointerPlace reports the scrolls and asks at each touch's down.
// forwardEvents.ts and both bindings read the answer from lastPointerPlace.

/**
 * A browser that sends no `scrollend`, and a scroller that unmounts, end this way.
 * Scroll events in a flick came up to 86 ms apart, and up to 171 ms apart on a page
 * that blocked for 150 ms at a time (Linux Chrome 159, 2026-12-23).
 */
const SCROLL_ENDS_AFTER_MS = 300

const lastScrolls = new Map<EventTarget, number>()

function dropEnded(now: number) {
  for (const [scroller, at] of lastScrolls) if (now - at >= SCROLL_ENDS_AFTER_MS) lastScrolls.delete(scroller)
}

export function noteScroll({ isTrusted, target, timeStamp }: Event) {
  if (!isTrusted || !target) return
  dropEnded(timeStamp)
  lastScrolls.set(target, timeStamp)
}

export function noteScrollEnd({ isTrusted, target }: Event) {
  if (isTrusted && target) lastScrolls.delete(target)
}

/** Whether a scroll was running when `event` happened. */
export function isScrollingAt({ timeStamp }: Event): boolean {
  dropEnded(timeStamp)
  return lastScrolls.size > 0
}

export function forgetScrolls() {
  lastScrolls.clear()
}
