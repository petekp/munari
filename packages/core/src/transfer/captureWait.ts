// Capture wait — how long a lift waits for a capture newer than itself.
//
// The law: a lift releases the page only onto pixels no older than the lift
// (decisions.md #65), and gives up waiting for them CURRENT_CAPTURE_WAIT_MS
// after its first drawn frame. The wait is timed in ms on performance.now(),
// not summed frame steps, because it bounds a capture's latency and must end
// before the 2 s landing bound of an overlapping Surface (decisions.md #111).
//
// The fault: the wait summed frame deltas capped at 33.3 ms, so below
// 7.5 frames a second it outlasted the landing bound and an overlapping
// Surface landed under a lift still waiting (issue #185, decisions.md #114).
//
// Ownership: the crossing law stamps the lift's first frame
// (`CrossingState.liftStartMs`); each binding asks this module, on a drawn
// frame and when it decides whether to keep claiming frames.

import type { CrossingState } from './crossing'
// The longest a lift waits for a capture newer than itself. Measured
// 2026-09-13 on snapDOM in genie: the demanded capture was uploaded about
// 30 ms after the lift, and a 1 ms bound released onto a capture ~10% of the
// figure's pixels away from the frozen pose, for one to two frames. 500 ms is
// an order of magnitude past that and still short of reading as a hang
// (decisions.md #65).
export const CURRENT_CAPTURE_WAIT_MS = 500

/** Has this lift waited out its bound for a current capture at `nowMs`? */
export function captureWaitOver(state: CrossingState, nowMs: number): boolean {
  return state.phase === 'lifting' && state.liftStartMs !== null && nowMs - state.liftStartMs >= CURRENT_CAPTURE_WAIT_MS
}
