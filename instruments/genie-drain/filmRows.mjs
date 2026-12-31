// Film rows — what the film sampler's rows say about a flight: the speed it
// leaves at, a count that went back, and a percentile.
//
// Pure reads. filmSampler.mjs owns the rows; film-window.mjs owns the verdicts
// and every other limit.

// At normal speed a flight clock that also counted the wait for the lift read
// 3.9 to 5.8 here in 6 cycles, and one that starts at the lift 1.0 to 1.6 in 10
// (m2, 2026-12-31). At 4x CPU the two overlap, and the picture check tells them
// apart.
export const FIRST_STEP_MAX = 2.5

/**
 * The speed of a minimize's first step over the mean speed of the three after
 * it. NaN when `trace` holds no such steps, which no limit passes.
 */
export function firstStepRatio(trace) {
  const moved = trace.findIndex((row) => row.away && row.progress > 0)
  const [still, first, later] = [trace[moved - 1], trace[moved], trace[moved + 3]]
  if (!still || !later || later.progress >= 1) return NaN
  const speed = (from, to) => (to.progress - from.progress) / (to.frameTime - from.frameTime)
  return speed(still, first) / speed(first, later)
}

/** The rows where the count `key` is missing or lower than before. */
export function regressed(rows, key) {
  let previous = -Infinity
  return rows.filter((row) => {
    const value = row[key]
    const bad = !Number.isFinite(value) || value < previous
    if (Number.isFinite(value)) previous = Math.max(previous, value)
    return bad
  })
}

export function percentile(values, p) {
  if (!values.length) return NaN
  const ordered = [...values].sort((a, b) => a - b)
  return ordered[Math.min(ordered.length - 1, Math.floor(ordered.length * p))]
}
