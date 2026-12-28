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
// Ownership: surfaceContentPress.ts holds a lift or a landing for this long.
// CanvasPointerGate.tsx and gpu/gpuPointerGate.ts keep their canvas touchable for a
// shorter one, through createTapWait.

import { lastPointerPlace } from '@munari/core'

/**
 * The click came 35 to 65 ms after the release in the iOS 26.2 Simulator, 2 to
 * 104 ms in Chrome 159 on Linux, and up to 295 ms there on a page that allows
 * double-tap zoom, which holds the first tap back (2026-12-22).
 */
export const TAP_CLICK_WITHIN_MS = 500

/**
 * How long the canvas stays touchable for a tap's click. On iOS that click came at
 * most 65 ms after the release, also on a page that allows double-tap zoom (iOS 26.2
 * Simulator, 2026-12-23), and Chrome sends one even after the canvas clears. Until the
 * canvas clears, a page control under it gets no pointerdown, though it still clicks
 * (Linux Chrome 159, 0 of 10), so this is shorter than the wait above.
 */
export const CANVAS_KEPT_FOR_TAP_MS = 150

// As in the kernel's pressCount.ts: Chrome counts a finger that slid 18 px as no tap.
const TAP_SLIDES_WITHIN_PX = 15

type Place = Pick<MouseEvent, 'clientX' | 'clientY'>

/** A touch the browser may answer with a click only after its release, followed from its press. Null for any other press. */
export function followLateTap(event: PointerEvent): ReturnType<typeof followTap> | null {
  const isLate = event.isTrusted && event.isPrimary && lastPointerPlace()?.touchedDuringScroll === true
  return isLate ? followTap(event) : null
}

/** Follows a touch from `start`. Each call notes where the finger is now, and answers whether it can still be a tap. */
export function followTap(start: Place): (now: Place) => boolean {
  let hasSlid = false
  return ({ clientX, clientY }) => {
    hasSlid ||= Math.hypot(clientX - start.clientX, clientY - start.clientY) > TAP_SLIDES_WITHIN_PX
    return !hasSlid
  }
}

/** Counts the taps whose click is still due. `onEnd` hears the last click, or that none came in time. */
export function createTapWait(onEnd: () => void) {
  let tapsDue = 0
  let limit = 0
  const stop = () => {
    window.clearTimeout(limit)
    tapsDue = 0
  }
  const end = () => {
    stop()
    onEnd()
  }
  return {
    isWaiting: () => tapsDue > 0,
    start() {
      window.clearTimeout(limit)
      tapsDue++
      limit = window.setTimeout(end, CANVAS_KEPT_FOR_TAP_MS)
    },
    hearClick(event: MouseEvent) {
      if (!event.isTrusted || tapsDue === 0) return
      tapsDue--
      if (tapsDue === 0) end()
    },
    stop,
  }
}
