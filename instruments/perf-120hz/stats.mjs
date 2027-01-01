// 120 Hz presentation statistics and independent-clock input scheduling.
//
// Evaluates motion smoothness, interaction latency, and content freshness
// independently against an explicit 120 Hz display interval (8.333 ms).
// Missing or malformed evidence (no refresh rate, too few steady samples,
// zero deltas, missing/NaN/negative frame records, untimed passes, missing
// frames, or page errors) returns 'invalid', never 'pass'.
//
// Reuses `meanInterval` and `median` from `../meanInterval.mjs` so Student t
// intervals above 30 df keep Cornish-Fisher accuracy and even-length medians
// use the midpoint.
//
// Ownership: instruments-only measurement helper (zero published payload).

import { meanInterval, median } from '../meanInterval.mjs'

export const HZ_120_BUDGET_MS = 1000 / 120
export const MISSED_REFRESH_FACTOR = 1.5
const REFRESH_TOLERANCE = 1.05
// Tight display-refresh gate: a 120 Hz panel runs at 8.333 ms ±1% (excludes 8.6 ms ~116 Hz panels).
const DISPLAY_REFRESH_TOLERANCE = 1.01
const DEFAULT_WARMUP_COUNT = 5
const DEFAULT_MIN_STEADY_SAMPLES = 10
const EXCEEDANCE_PCT_LIMIT = 1
const ALLOWED_EXCLUDES = new Set(['interaction', 'freshness'])

function isFiniteNonNeg(value) {
  return Number.isFinite(value) && value >= 0
}

function isNonNegInt(value) {
  return Number.isInteger(value) && value >= 0
}

function quantile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))
  return sorted[idx]
}

function summarizeSlice(values, targetMs, allowZeroDeltas) {
  if (values.length === 0) return null
  for (const v of values) {
    if (!Number.isFinite(v) || v < 0) {
      throw new Error(`Interval sample must be finite and non-negative, got ${String(v)}`)
    }
    if (!allowZeroDeltas && v === 0) {
      throw new Error('Presentation interval must be strictly positive')
    }
  }
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const mean = sorted.reduce((sum, v) => sum + v, 0) / n
  if (!Number.isFinite(mean) || mean <= 0) {
    throw new Error('Interval clock did not advance')
  }
  const exceedanceThresholdMs = targetMs * REFRESH_TOLERANCE
  const longIntervalThresholdMs = targetMs * MISSED_REFRESH_FACTOR
  let overTargetCount = 0
  let exceedanceCount = 0
  let longIntervalCount = 0
  let estimatedLostRefreshes = 0
  let currentRun = 0
  let longestLongRun = 0
  let jitterMax = 0
  const jitters = []
  for (const v of values) {
    if (v > targetMs) overTargetCount += 1
    if (v > exceedanceThresholdMs) exceedanceCount += 1
    if (v > longIntervalThresholdMs) {
      longIntervalCount += 1
      estimatedLostRefreshes += Math.max(1, Math.round(v / targetMs) - 1)
      currentRun += 1
      if (currentRun > longestLongRun) longestLongRun = currentRun
    } else {
      currentRun = 0
    }
    const jitter = Math.abs(v - targetMs)
    jitters.push(jitter)
    if (jitter > jitterMax) jitterMax = jitter
  }
  jitters.sort((a, b) => a - b)
  return {
    samples: n,
    mean,
    p50: quantile(sorted, 0.5),
    p90: quantile(sorted, 0.9),
    p95: quantile(sorted, 0.95),
    p99: quantile(sorted, 0.99),
    p999: quantile(sorted, 0.999),
    max: sorted[n - 1],
    overTargetCount,
    overTargetPct: (100 * overTargetCount) / n,
    exceedanceCount,
    exceedancePct: (100 * exceedanceCount) / n,
    longIntervalCount,
    longIntervalPct: (100 * longIntervalCount) / n,
    estimatedLostRefreshes,
    longestLongRun,
    jitterP95: quantile(jitters, 0.95),
    jitterMax,
    exceedanceThresholdMs,
    longIntervalThresholdMs,
  }
}

export function summarizeIntervals(deltas, options = {}) {
  const targetMs = options.targetMs ?? HZ_120_BUDGET_MS
  const warmupCount = options.warmupCount ?? DEFAULT_WARMUP_COUNT
  const allowZeroDeltas = options.allowZeroDeltas ?? true
  if (!Number.isFinite(targetMs) || targetMs <= 0) {
    throw new Error(`targetMs must be positive, got ${String(targetMs)}`)
  }
  if (!isNonNegInt(warmupCount)) {
    throw new Error(`warmupCount must be a non-negative integer, got ${String(warmupCount)}`)
  }
  if (!Array.isArray(deltas) || deltas.length === 0) return null
  const all = summarizeSlice(deltas, targetMs, allowZeroDeltas)
  const warmupSlice = deltas.slice(0, warmupCount)
  const warmupMax = warmupSlice.length > 0 ? Math.max(...warmupSlice) : 0
  const steadyValues = deltas.slice(warmupCount)
  const steady = steadyValues.length > 0 ? summarizeSlice(steadyValues, targetMs, allowZeroDeltas) : null
  return { targetMs, warmupCount: warmupSlice.length, warmupMax, all, steady }
}

function validateConfig(opts) {
  const reasons = []
  if (!Array.isArray(opts.exclude) || opts.exclude.some((item) => !ALLOWED_EXCLUDES.has(item))) {
    reasons.push('exclude must contain only "interaction" or "freshness"')
  }
  if (!isNonNegInt(opts.warmupCount)) reasons.push(`invalid warmupCount (${String(opts.warmupCount)})`)
  if (!isNonNegInt(opts.minSteadySamples) || opts.minSteadySamples < 1) {
    reasons.push(`invalid minSteadySamples (${String(opts.minSteadySamples)})`)
  }
  if (!isNonNegInt(opts.untimed)) reasons.push(`invalid untimed (${String(opts.untimed)})`)
  else if (opts.untimed > 0) reasons.push(`${opts.untimed} untimed pass(es)`)
  if (!isNonNegInt(opts.missingFrames)) reasons.push(`invalid missingFrames (${String(opts.missingFrames)})`)
  else if (opts.missingFrames > 0) reasons.push(`${opts.missingFrames} missing display frame(s)`)
  if (!Array.isArray(opts.pageErrors)) reasons.push('pageErrors must be an array')
  else if (opts.pageErrors.length > 0) reasons.push(`${opts.pageErrors.length} page error(s)`)
  if (!Number.isFinite(opts.actualRefreshMs) || opts.actualRefreshMs <= 0) {
    reasons.push('missing or invalid actualRefreshMs (required to certify 120 Hz)')
  } else if (opts.actualRefreshMs > HZ_120_BUDGET_MS * DISPLAY_REFRESH_TOLERANCE) {
    reasons.push(`display refresh ${opts.actualRefreshMs.toFixed(2)} ms is slower than 120 Hz (${HZ_120_BUDGET_MS.toFixed(2)} ms ±1%)`)
  }
  if (!isFiniteNonNeg(opts.maxInputAgeMs)) reasons.push(`invalid maxInputAgeMs (${String(opts.maxInputAgeMs)})`)
  if (!isFiniteNonNeg(opts.maxFreshnessAgeMs)) reasons.push(`invalid maxFreshnessAgeMs (${String(opts.maxFreshnessAgeMs)})`)
  if (!isNonNegInt(opts.maxFirstResponseFrames)) {
    reasons.push(`invalid maxFirstResponseFrames (${String(opts.maxFirstResponseFrames)})`)
  }
  return reasons
}

function summarizeValidatedMotion(deltas, warmupCount, minSteadySamples) {
  if (!Array.isArray(deltas) || deltas.length === 0) {
    return { summary: null, invalid: ['no interval samples recorded'] }
  }
  try {
    const summary = summarizeIntervals(deltas, {
      targetMs: HZ_120_BUDGET_MS,
      warmupCount,
      allowZeroDeltas: false,
    })
    if (!summary?.steady || summary.steady.samples < minSteadySamples) {
      const got = summary?.steady?.samples ?? 0
      return {
        summary,
        invalid: [`insufficient steady samples (${got} < ${minSteadySamples}) after warmup (${warmupCount})`],
      }
    }
    return { summary, invalid: [] }
  } catch (err) {
    return { summary: null, invalid: [err instanceof Error ? err.message : String(err)] }
  }
}

function scoreInteraction(records, limitAge, limitExtra) {
  let inputViolations = 0
  let maxInputAgeMs = 0
  let responseViolations = 0
  let maxExtra = 0
  let staleInputIdViolations = 0
  const invalid = []
  for (let i = 0; i < records.length; i++) {
    const rec = records[i]
    if (!rec || !isFiniteNonNeg(rec.inputAgeMs) || !isNonNegInt(rec.firstResponseExtraFrames)) {
      invalid.push(`frameRecords[${i}] missing or malformed interaction fields`)
      continue
    }
    if (rec.inputAgeMs > maxInputAgeMs) maxInputAgeMs = rec.inputAgeMs
    if (rec.inputAgeMs > limitAge) inputViolations += 1
    if (rec.firstResponseExtraFrames > maxExtra) maxExtra = rec.firstResponseExtraFrames
    if (rec.firstResponseExtraFrames > limitExtra) responseViolations += 1
    const hasIds = rec.representedInputId !== undefined || rec.latestEligibleInputId !== undefined
    if (hasIds && rec.representedInputId !== rec.latestEligibleInputId) staleInputIdViolations += 1
  }
  const reasons = []
  if (inputViolations > 0) reasons.push(`inputAgeMs exceeded ${limitAge.toFixed(2)} ms on ${inputViolations} frame(s) (max ${maxInputAgeMs.toFixed(2)} ms)`)
  if (responseViolations > 0) reasons.push(`firstResponseExtraFrames exceeded ${limitExtra} on ${responseViolations} frame(s) (max ${maxExtra})`)
  if (staleInputIdViolations > 0) reasons.push(`displayed input lagged latest eligible input on ${staleInputIdViolations} frame(s)`)
  return {
    invalid,
    reasons,
    state: {
      excluded: false,
      inputViolations,
      maxInputAgeMs,
      firstResponseViolations: responseViolations,
      maxFirstResponseExtraFrames: maxExtra,
      staleInputIdViolations,
      ok: invalid.length === 0 && reasons.length === 0,
    },
  }
}

function scoreFreshness(records, limitAge) {
  let violations = 0
  let maxAgeMs = 0
  const invalid = []
  for (let i = 0; i < records.length; i++) {
    const rec = records[i]
    if (!rec || !isFiniteNonNeg(rec.freshnessAgeMs)) {
      invalid.push(`frameRecords[${i}] missing or malformed freshnessAgeMs`)
      continue
    }
    if (rec.freshnessAgeMs > maxAgeMs) maxAgeMs = rec.freshnessAgeMs
    if (rec.freshnessAgeMs > limitAge) violations += 1
  }
  const reasons = violations > 0
    ? [`freshnessAgeMs exceeded ${limitAge.toFixed(2)} ms on ${violations} frame(s) (max ${maxAgeMs.toFixed(2)} ms)`]
    : []
  return {
    invalid,
    reasons,
    state: { excluded: false, violations, maxAgeMs, ok: invalid.length === 0 && reasons.length === 0 },
  }
}

function evaluateExcluded(name) {
  return name === 'interaction'
    ? { excluded: true, inputViolations: 0, maxInputAgeMs: 0, firstResponseViolations: 0, maxFirstResponseExtraFrames: 0, staleInputIdViolations: 0, ok: false }
    : { excluded: true, violations: 0, maxAgeMs: 0, ok: false }
}

function scoreMotionFailures(steady) {
  const reasons = []
  if (!steady) return reasons
  if (steady.longIntervalCount > 0) {
    reasons.push(`motion had ${steady.longIntervalCount}/${steady.samples} long intervals (> ${steady.longIntervalThresholdMs.toFixed(2)} ms, ~${steady.estimatedLostRefreshes} lost refreshes)`)
  }
  if (steady.exceedancePct > EXCEEDANCE_PCT_LIMIT) {
    reasons.push(`motion exceedance ${steady.exceedancePct.toFixed(2)}% (${steady.exceedanceCount}/${steady.samples} > ${steady.exceedanceThresholdMs.toFixed(2)} ms) exceeds ${EXCEEDANCE_PCT_LIMIT}%`)
  }
  if (steady.p99 > steady.exceedanceThresholdMs) {
    reasons.push(`motion steady p99 ${steady.p99.toFixed(2)} ms exceeds 120 Hz tolerance ${steady.exceedanceThresholdMs.toFixed(2)} ms`)
  }
  return reasons
}

function checkFrameIds(records) {
  const seen = new Set()
  const invalid = []
  for (let i = 0; i < records.length; i++) {
    const id = records[i]?.frameId
    if (id === undefined) continue
    if (seen.has(id)) invalid.push(`duplicate frameId "${String(id)}" in frameRecords[${i}]`)
    seen.add(id)
  }
  return invalid
}

function scoreFrameEvidence(frameRecords, steadySamples, exclude, limits) {
  const skipInteraction = exclude.includes('interaction')
  const skipFreshness = exclude.includes('freshness')
  const invalid = []
  if ((!skipInteraction || !skipFreshness) && (!Array.isArray(frameRecords) || frameRecords.length < steadySamples)) {
    const got = Array.isArray(frameRecords) ? frameRecords.length : 0
    invalid.push(`insufficient frameRecords (${got} < ${steadySamples} steady samples)`)
  }
  const safeRecords = Array.isArray(frameRecords) ? frameRecords : []
  invalid.push(...checkFrameIds(safeRecords))
  const interaction = skipInteraction
    ? { invalid: [], reasons: [], state: evaluateExcluded('interaction') }
    : scoreInteraction(safeRecords, limits.maxInputAgeMs, limits.maxFirstResponseFrames)
  const freshness = skipFreshness
    ? { invalid: [], reasons: [], state: evaluateExcluded('freshness') }
    : scoreFreshness(safeRecords, limits.maxFreshnessAgeMs)
  invalid.push(...interaction.invalid, ...freshness.invalid)
  return {
    invalid,
    reasons: [...interaction.reasons, ...freshness.reasons],
    interaction: interaction.state,
    freshness: freshness.state,
  }
}

function normalizeConfig(options) {
  return {
    exclude: options.exclude ?? [],
    warmupCount: options.warmupCount ?? DEFAULT_WARMUP_COUNT,
    minSteadySamples: options.minSteadySamples ?? DEFAULT_MIN_STEADY_SAMPLES,
    untimed: options.untimed ?? 0,
    missingFrames: options.missingFrames ?? 0,
    pageErrors: options.pageErrors ?? [],
    actualRefreshMs: options.actualRefreshMs,
    maxInputAgeMs: options.maxInputAgeMs ?? HZ_120_BUDGET_MS,
    maxFreshnessAgeMs: options.maxFreshnessAgeMs ?? HZ_120_BUDGET_MS,
    maxFirstResponseFrames: options.maxFirstResponseFrames ?? 0,
  }
}

export function evaluate120HzRun(options = {}) {
  if ('targetMs' in options && options.targetMs !== undefined && Math.abs(options.targetMs - HZ_120_BUDGET_MS) > 0.01) {
    return {
      verdict: 'invalid',
      targetMs: HZ_120_BUDGET_MS,
      reasons: [`evaluate120HzRun is pinned to 120 Hz (${HZ_120_BUDGET_MS.toFixed(2)} ms), got targetMs=${String(options.targetMs)}`],
      motion: null,
      warmupMax: 0,
      interaction: evaluateExcluded('interaction'),
      freshness: evaluateExcluded('freshness'),
    }
  }
  const cfg = normalizeConfig(options)
  const invalidReasons = validateConfig(cfg)
  const { summary, invalid: motionInvalid } = summarizeValidatedMotion(options.deltas, cfg.warmupCount, cfg.minSteadySamples)
  invalidReasons.push(...motionInvalid)
  const steady = summary?.steady ?? null
  const evidence = scoreFrameEvidence(options.frameRecords, steady?.samples ?? 0, Array.isArray(cfg.exclude) ? cfg.exclude : [], cfg)
  invalidReasons.push(...evidence.invalid)
  const failReasons = [...scoreMotionFailures(steady), ...evidence.reasons]
  const hasInvalid = invalidReasons.length > 0
  return {
    verdict: hasInvalid ? 'invalid' : failReasons.length > 0 ? 'fail' : 'pass',
    targetMs: HZ_120_BUDGET_MS,
    reasons: hasInvalid ? invalidReasons : failReasons,
    motion: steady,
    warmupMax: summary?.warmupMax ?? 0,
    interaction: evidence.interaction,
    freshness: evidence.freshness,
  }
}

export function comparePairedBlocks(baseSamples, candidateSamples, options = {}) {
  const absThresholdMs = options.absThresholdMs ?? 0.25
  const relThreshold = options.relThreshold ?? 0.05
  if (!isFiniteNonNeg(absThresholdMs) || !isFiniteNonNeg(relThreshold)) {
    return { verdict: 'invalid', reason: 'comparison thresholds must be finite and non-negative' }
  }
  if (!Array.isArray(baseSamples) || !Array.isArray(candidateSamples) || baseSamples.length < 2 || baseSamples.length !== candidateSamples.length) {
    return { verdict: 'invalid', reason: 'paired samples must be equal-length arrays with at least 2 blocks' }
  }
  const n = baseSamples.length
  const diffs = []
  let baseSum = 0
  for (let i = 0; i < n; i++) {
    const b = baseSamples[i]
    const c = candidateSamples[i]
    if (!isFiniteNonNeg(b) || !isFiniteNonNeg(c)) {
      return { verdict: 'invalid', reason: `non-finite or negative sample at block ${i}` }
    }
    baseSum += b
    diffs.push(c - b)
  }
  const baseMeanMs = baseSum / n
  const interval = meanInterval(diffs)
  const zeroVariance = interval.low === interval.high
  const thresholdMs = Math.max(absThresholdMs, baseMeanMs * relThreshold)
  if (!Number.isFinite(interval.low) || !Number.isFinite(interval.high) || !Number.isFinite(thresholdMs)) {
    return { verdict: 'invalid', reason: 'comparison statistics overflowed or became non-finite' }
  }
  let verdict = 'inconclusive'
  if (interval.low > thresholdMs) verdict = 'regressed'
  else if (interval.high < -thresholdMs) verdict = 'improved'
  else if (interval.low >= -thresholdMs && interval.high <= thresholdMs) verdict = 'within-noise'
  return {
    verdict,
    blocks: n,
    baseMeanMs,
    meanDeltaMs: interval.mean,
    medianDeltaMs: median(diffs),
    ciLowMs: interval.low,
    ciHighMs: interval.high,
    thresholdMs,
    zeroVariance,
  }
}

export function createClockedInputSchedule(options = {}) {
  const { durationMs, intervalMs } = options
  if (!isFiniteNonNeg(durationMs)) throw new Error(`durationMs must be non-negative, got ${String(durationMs)}`)
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new Error(`intervalMs must be positive, got ${String(intervalMs)}`)
  const timestamps = []
  for (let t = 0; t <= durationMs; t += intervalMs) timestamps.push(t)
  const allowed = new Set(timestamps)
  const recorded = new Set()
  const drifts = []
  let lastActualMs = -Infinity
  let lateDispatches = 0
  let maxDriftMs = 0
  return {
    timestamps,
    recordDispatch(intendedMs, actualMs) {
      if (!Number.isFinite(intendedMs) || !allowed.has(intendedMs)) {
        throw new Error(`intendedMs ${String(intendedMs)} does not match any scheduled slot`)
      }
      if (recorded.has(intendedMs)) {
        throw new Error(`duplicate dispatch recorded for slot ${intendedMs}`)
      }
      if (!Number.isFinite(actualMs) || actualMs < lastActualMs) {
        throw new Error(`actualMs ${String(actualMs)} must be finite and monotonic (>= ${String(lastActualMs)})`)
      }
      recorded.add(intendedMs)
      lastActualMs = actualMs
      const driftMs = actualMs - intendedMs
      drifts.push(driftMs)
      if (driftMs > maxDriftMs) maxDriftMs = driftMs
      if (driftMs > intervalMs) lateDispatches += 1
      return driftMs
    },
    summary() {
      const sorted = [...drifts].sort((a, b) => a - b)
      return {
        scheduled: timestamps.length,
        dispatched: drifts.length,
        skipped: timestamps.length - drifts.length,
        lateDispatches,
        maxDriftMs,
        p95DriftMs: sorted.length > 0 ? quantile(sorted, 0.95) : 0,
        complete: drifts.length === timestamps.length,
      }
    },
  }
}
