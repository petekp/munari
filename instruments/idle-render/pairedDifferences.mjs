// Paired differences — each variant's difference from a baseline loaded in the
// same round and group, with a two-sided 95% Student t interval over rounds.
// Pairing within a round cancels the drift a long run picks up (thermal state,
// other work on the machine), which unpaired means would carry.

// Two-sided 95% Student t quantiles by degrees of freedom.
const T95 = [NaN, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131]

export function pairedDifferences(rows, { baseline, metrics, group }) {
  const summary = []
  for (const groupValue of new Set(rows.map((row) => row[group]))) {
    const measured = rows.filter((row) => row[group] === groupValue && !row.failed)
    for (const variant of new Set(measured.map((row) => row.variant))) {
      if (variant === baseline) continue
      for (const metric of metrics) {
        const differences = []
        for (const row of measured.filter((row) => row.variant === variant)) {
          const base = measured.find((other) => other.variant === baseline && other.round === row.round)
          if (base && Number.isFinite(row[metric]) && Number.isFinite(base[metric])) differences.push(row[metric] - base[metric])
        }
        const n = differences.length
        if (n < 2) continue
        const mean = differences.reduce((sum, value) => sum + value, 0) / n
        const sd = Math.sqrt(differences.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1))
        const half = (T95[n - 1] ?? 1.96) * sd / Math.sqrt(n)
        summary.push({ [group]: groupValue, variant, metric, n, mean, low: mean - half, high: mean + half })
      }
    }
  }
  return summary
}
