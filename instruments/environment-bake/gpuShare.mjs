// GPU share — whether a run of live bakes kept to the share of the GPU
// decisions.md #135 grants them, judged from when each bake started.
//
// The law: over any stretch of wall time, live bakes spend at most SHARE of
// it as GPU time, plus a burst of SHARE × SHARE_WINDOW_MS. A run breaks it
// when the bakes from one start up to a later one cost more than that
// stretch allows. A page cannot read a bake's GPU time without the
// library's own timer, so each bake is costed at a lower bound the caller
// measured independently: an overrun under the bound is an overrun in fact.
//
// The fault: the check this replaces wanted a rest of twice each bake's GPU
// time after every bake, and failed a share budget that keeps the contract
// on m2's WebGL 2 (Chrome 159, 2026-12-19): two gaps of 28.2 and 18.8 ms
// against the 29.7 ms it required.
//
// Ownership: this module keeps its own copy of the contract, so a drifted
// library constant fails the check rather than moving the bar;
// environmentBakeVerdicts.mjs supplies the bound.

export const SHARE = 1 / 3
export const SHARE_WINDOW_MS = 50

/**
 * The worst overrun starting at each bake: the later bake whose stretch
 * from it spent the most over what the contract allows, when each bake
 * costs `costMs`.
 */
export function shareOverruns(starts, costMs) {
  const burstMs = SHARE * SHARE_WINDOW_MS
  const overruns = []
  for (let first = 0; first < starts.length; first++) {
    let worst = null
    for (let last = first + 1; last < starts.length; last++) {
      const spentMs = (last - first) * costMs
      const allowedMs = SHARE * (starts[last] - starts[first]) + burstMs
      if (spentMs > allowedMs && (worst === null || spentMs - allowedMs > worst.spentMs - worst.allowedMs)) worst = { first, last, spentMs, allowedMs }
    }
    if (worst) overruns.push(worst)
  }
  return overruns
}

/**
 * The most any stretch of the run spent of what its share and one burst
 * allow, when each bake costs `costMs`: over 1 exactly when `shareOverruns`
 * finds one.
 */
export function shareSpentFraction(starts, costMs) {
  const burstMs = SHARE * SHARE_WINDOW_MS
  let most = 0
  for (let first = 0; first < starts.length; first++) {
    for (let last = first + 1; last < starts.length; last++) most = Math.max(most, ((last - first) * costMs) / (SHARE * (starts[last] - starts[first]) + burstMs))
  }
  return most
}
