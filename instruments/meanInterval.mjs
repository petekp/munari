// Mean interval — a sample's mean with its two-sided 95% Student t interval.
//
// The interval covers the values it is given and nothing else. Blocks from one
// page load share that load's conditions, so give it paired differences, where
// those conditions cancel.

// Quantiles for 1 to 30 degrees of freedom; above 30 the Cornish-Fisher
// expansion around the normal quantile is within 0.001.
const T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
  2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042]
function t95(df) {
  if (df <= T95.length) return T95[df - 1]
  const z = 1.959964
  return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df ** 2)
    + (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * df ** 3)
}

export const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

export function meanInterval(values) {
  const center = mean(values)
  const variance = values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1)
  const half = t95(values.length - 1) * Math.sqrt(variance / values.length)
  return { mean: center, low: center - half, high: center + half }
}

/**
 * The wider of two intervals over values measured in several page loads: over
 * the mean of each load, and over all values as if each stood alone. `over`
 * names the one returned.
 */
export function widerInterval(loads) {
  const overLoads = meanInterval(loads.map(mean))
  const overGroups = meanInterval(loads.flat())
  return overLoads.high - overLoads.low > overGroups.high - overGroups.low ? { ...overLoads, over: 'loads' } : { ...overGroups, over: 'groups' }
}

/** `0.319 (95 % interval 0.238 to 0.400)` */
export function intervalText(values) {
  const { mean: center, low, high } = meanInterval(values)
  return `${center.toFixed(3)} (95 % interval ${low.toFixed(3)} to ${high.toFixed(3)})`
}
