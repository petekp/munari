// Page clock — the page's real time while the hold marker may hold
// performance.now still.
//
// The law: the recorder ends a recording at a page time, so it reads the
// clock itself, never the value a hold change leaves performance.now frozen
// at. The marker freezes performance.now on the page's performance object
// only, so the prototype's method still reads the clock. pageClockNow runs in
// the page: it is serialized and reads no module scope.
//
// holdMarker.ts owns the freeze; recorders.mjs reads this clock.

/** performance.timeOrigin + performance.now(), as the page reads it outside a hold change. */
export function pageClockNow(): number {
  const unfrozen: Performance = Object.getPrototypeOf(performance)
  return performance.timeOrigin + unfrozen.now.call(performance)
}
