// Tap wait — how long to keep a Surface able to hear a tap after the finger lifts,
// and which releases to do it for.
//
// The law: a touch that lands during a scroll may only stop it. The browser sends its
// click some time after the release, or never, and the relay presses the content from
// inside that click (decisions.md #139). Until then the content, and the canvas that
// heard the press, stay as they are. A tap the browser swallows sends no signal, so
// the wait has a limit. A finger that slid is no tap and waits for nothing, and
// neither does a touch that landed with no scroll running.
//
// Ownership: surfaceContentPress.ts holds a lift or a landing for this long, and
// CanvasPointerGate.tsx keeps the canvas touchable.

/**
 * The click came 35 to 65 ms after the release in the iOS 26.2 Simulator, 2 to
 * 104 ms in Chrome 159 on Linux, and up to 295 ms there on a page that allows
 * double-tap zoom, which holds the first tap back (2026-12-22).
 */
export const TAP_CLICK_WITHIN_MS = 500

// As in the kernel's pressCount.ts: Chrome counts a finger that slid 18 px as no tap.
const TAP_SLIDES_WITHIN_PX = 15

type Place = Pick<MouseEvent, 'clientX' | 'clientY'>

/** Follows a touch from `start`. Each call notes where the finger is now, and answers whether it can still be a tap. */
export function followTap(start: Place): (now: Place) => boolean {
  let hasSlid = false
  return ({ clientX, clientY }) => {
    hasSlid ||= Math.hypot(clientX - start.clientX, clientY - start.clientY) > TAP_SLIDES_WITHIN_PX
    return !hasSlid
  }
}
