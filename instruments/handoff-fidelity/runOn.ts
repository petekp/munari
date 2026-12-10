// Run-on — how far moving content travels between page frames at a handoff:
// into the frame where a lift stops it, and across the first frames after a
// landing, read from the recorded pixels.
//
// The law of a lift: held content stops, and its last move is one frame of
// travel forward. Measured 2026-12-10 on m2 (Chrome 159, the motion fixtures,
// both entries and engines, DPR 1 and 2): a hold paused at the main thread's
// time stepped the bar back one frame of travel on 10 of 18 lifts, because
// the frame before showed the compositor's later pose. The step fell before
// the hold changed, so the frames compared at the lift did not show it
// (decisions.md #66).
//
// The law of a landing: content the page takes back runs on at its own speed from the
// pose the landing frame shows. Each of the next RUN_ON_FRAMES page frames
// shows it one frame of travel further than the frame before, not the same
// pose and not two frames on. The landing frame alone cannot show this: run.mjs compares it with the scene's last frame,
// and a resume that runs on from a later pose leaves the two equal.
// Measured 2026-12-10 on m2 (Chrome 159, native, the motion-live fixtures):
// landings resumed by a start time set from document.timeline matched the
// scene's last frame, then moved the bar two or three frames of travel (6.8
// to 10.3 CSS px at 3.42 px a frame) on 9 of 12 landings (decisions.md #66).
//
// The travel is the shift along the motion's axis that least differs, in
// squared difference, between the two frames' averages across that axis, over the content's swept box widened by
// RUN_ON_REACH frames of travel each way, refined to a fraction of a device
// pixel. The expected travel is the content's velocity times the time between
// the two page frames, which the page clock records (screencastCoverage.ts).
// Still ink inside the widened box pulls the measure toward zero, so it fits
// content that covers most of its box, such as the fixture's bar on its
// track. The frame times are the main thread's, and the compositor draws by
// its own; across 96 frame pairs after clean landings the two agreed to
// within 0.2 px of travel (m2, 2026-12-10). A lead that changes between two
// frames reads as a skip or a hold, so it can fail a landing but not pass one.
//
// The stop is the last pair of page frames that moved, searched back from the
// lift's reference frame across STOP_SEARCH_FRAMES. A pair that moved less
// than half a frame of travel reads as still.
//
// Ownership: movingInk.ts measures the box, its velocity and how long that
// velocity lasts; run.mjs picks the frames; this module measures and judges.
// measureTravel runs in the page: it is serialized and reads no module scope.

/** Frames of travel the search reaches past the content's swept box, each way. */
export const RUN_ON_REACH = 3

/**
 * Page frames after the landing frame that are judged. A change the main
 * thread makes shows a frame or two late, because Chrome draws composited
 * animations ahead of the main thread (decisions.md #66).
 */
export const RUN_ON_FRAMES = 3

/**
 * Page frames before a lift's hold change searched for the stop. The hold
 * began one to six frames before the change in every lift measured
 * (2026-12-10).
 */
export const STOP_SEARCH_FRAMES = 30

/** The travel between two consecutive page frames at a handoff. */
export interface RunOn {
  /** Velocity times the time between the two frames, in device px along the motion's axis. */
  readonly expected: number
  /** The travel read from the frames, in device px along the same axis. */
  readonly measured: number
  /** Half the expected travel: the most the two may differ by. */
  readonly tolerance: number
}

export const runOnHolds = ({ expected, measured, tolerance }: RunOn): boolean => Math.abs(measured - expected) <= tolerance

/**
 * The pair in which held content stopped: the newest pair that moved, from
 * pairs listed oldest first and ending at the lift's reference frame. Null
 * when every pair is still.
 */
export function stopOf(pairs: readonly RunOn[]): RunOn | null {
  for (let i = pairs.length - 1; i >= 0; i--) {
    const pair = pairs[i]
    if (pair && Math.abs(pair.measured) > pair.tolerance) return pair
  }
  return null
}

/**
 * The shift, in device px, that best moves `before` onto `after` along
 * `axis`, searched up to `reach` px each way. Both are RGBA regions of
 * `width` by `height` pixels.
 */
export function measureTravel(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number, height: number, axis: 'x' | 'y', reach: number): number {
  const length = axis === 'x' ? width : height
  const across = axis === 'x' ? height : width
  const profile = (data: Uint8ClampedArray) => {
    const sums = new Float64Array(length)
    for (let i = 0; i < length; i++) {
      let sum = 0
      for (let j = 0; j < across; j++) {
        const at = (axis === 'x' ? j * width + i : i * width + j) * 4
        sum += (data[at] ?? 0) + (data[at + 1] ?? 0) + (data[at + 2] ?? 0)
      }
      sums[i] = sum / across
    }
    return sums
  }
  const [a, b] = [profile(before), profile(after)]
  const cost = (shift: number) => {
    let total = 0
    let count = 0
    for (let i = Math.max(0, -shift); i < Math.min(length, length - shift); i++) {
      const difference = (a[i] ?? 0) - (b[i + shift] ?? 0)
      total += difference * difference
      count++
    }
    return count > 0 ? total / count : Infinity
  }
  const limit = Math.min(Math.ceil(reach), length - 1)
  const costs = new Map<number, number>()
  let best = 0
  for (let shift = -limit; shift <= limit; shift++) {
    costs.set(shift, cost(shift))
    if ((costs.get(shift) ?? Infinity) < (costs.get(best) ?? Infinity)) best = shift
  }
  const [left, middle, right] = [costs.get(best - 1), costs.get(best), costs.get(best + 1)]
  if (left === undefined || middle === undefined || right === undefined) return best
  const curve = left - 2 * middle + right
  return curve > 0 ? best + (left - right) / (2 * curve) : best
}
