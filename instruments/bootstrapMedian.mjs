// Bootstrap median — the median of paired differences with its percentile
// bootstrap 95% interval, rounded to `digits` decimal places.
//
// The seed is fixed, so a run's interval can be recomputed from its printed
// rounds.
import { median } from './meanInterval.mjs'

const BOOTSTRAP_RESAMPLES = 20_000

export function bootstrapMedian(diffs, digits) {
  let seed = 12345
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const medians = []
  for (let i = 0; i < BOOTSTRAP_RESAMPLES; i++) medians.push(median(diffs.map(() => diffs[Math.floor(next() * diffs.length)])))
  medians.sort((a, b) => a - b)
  const round = (n) => Number(n.toFixed(digits))
  return {
    pairs: diffs.length,
    median: round(median(diffs)),
    ci95: [round(medians[Math.floor(BOOTSTRAP_RESAMPLES * 0.025)]), round(medians[Math.floor(BOOTSTRAP_RESAMPLES * 0.975)])],
  }
}
