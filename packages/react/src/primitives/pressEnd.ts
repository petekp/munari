// Press end — the end of a press on the scene, wherever it happens.
//
// The law: the end is the pointer's `pointerup` or `pointercancel`, or a lost press.
// A copy sent to the canvas in place of the browser's event counts, because the
// native route and an open select's list stop the browser's own. An event forwarded
// into a Surface does not. `followPress` hears only the browser's own events.

import { isRelayed, onPressLost } from '@munari/core'

/** Calls `end` once when the press of `pointerId` ends, and says whether it ended without a release. */
export function onPressEnd(pointerId: number, end: (isCancelled: boolean) => void): void {
  const listening = new AbortController()
  const finish = (isCancelled: boolean) => {
    listening.abort()
    stopLost()
    end(isCancelled)
  }
  const stopLost = onPressLost(() => finish(true))
  const onEnd = (event: PointerEvent) => {
    if (event.pointerId === pointerId && !isRelayed(event)) finish(event.type === 'pointercancel')
  }
  for (const type of ['pointerup', 'pointercancel'] as const) {
    window.addEventListener(type, onEnd, { capture: true, signal: listening.signal })
  }
}
