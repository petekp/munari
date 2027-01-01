export const HZ_120_BUDGET_MS: number
export const MISSED_REFRESH_FACTOR: number

export type ExcludeCategory = 'interaction' | 'freshness'

export interface IntervalSliceSummary {
  readonly samples: number
  readonly mean: number
  readonly p50: number
  readonly p90: number
  readonly p95: number
  readonly p99: number
  readonly p999: number
  readonly max: number
  readonly overTargetCount: number
  readonly overTargetPct: number
  readonly exceedanceCount: number
  readonly exceedancePct: number
  readonly longIntervalCount: number
  readonly longIntervalPct: number
  readonly estimatedLostRefreshes: number
  readonly longestLongRun: number
  readonly jitterP95: number
  readonly jitterMax: number
  readonly exceedanceThresholdMs: number
  readonly longIntervalThresholdMs: number
}

export interface IntervalSummary {
  readonly targetMs: number
  readonly warmupCount: number
  readonly warmupMax: number
  readonly all: IntervalSliceSummary
  readonly steady: IntervalSliceSummary | null
}

export interface FrameRecord {
  readonly frameId?: string | number
  readonly inputAgeMs?: number | null
  readonly freshnessAgeMs?: number | null
  readonly firstResponseExtraFrames?: number | null
  readonly representedInputId?: string | number
  readonly latestEligibleInputId?: string | number
}

export interface EvaluationResult {
  readonly verdict: 'pass' | 'fail' | 'invalid'
  readonly targetMs: number
  readonly reasons: readonly string[]
  readonly motion: IntervalSliceSummary | null
  readonly warmupMax: number
  readonly interaction: {
    readonly excluded: boolean
    readonly inputViolations: number
    readonly maxInputAgeMs: number
    readonly firstResponseViolations: number
    readonly maxFirstResponseExtraFrames: number
    readonly staleInputIdViolations: number
    readonly ok: boolean
  }
  readonly freshness: {
    readonly excluded: boolean
    readonly violations: number
    readonly maxAgeMs: number
    readonly ok: boolean
  }
}

export interface PairedComparison {
  readonly verdict: 'improved' | 'regressed' | 'within-noise' | 'inconclusive' | 'invalid'
  readonly reason?: string
  readonly blocks?: number
  readonly baseMeanMs?: number
  readonly meanDeltaMs?: number
  readonly medianDeltaMs?: number
  readonly ciLowMs?: number
  readonly ciHighMs?: number
  readonly thresholdMs?: number
  readonly zeroVariance?: boolean
}

export interface ClockedInputSchedule {
  readonly timestamps: readonly number[]
  recordDispatch(intendedMs: number, actualMs: number): number
  summary(): {
    readonly scheduled: number
    readonly dispatched: number
    readonly skipped: number
    readonly lateDispatches: number
    readonly maxDriftMs: number
    readonly p95DriftMs: number
    readonly complete: boolean
  }
}

export function summarizeIntervals(
  deltas: readonly number[],
  options?: { readonly targetMs?: number; readonly warmupCount?: number; readonly allowZeroDeltas?: boolean },
): IntervalSummary | null

export function evaluate120HzRun(options?: {
  readonly deltas?: readonly number[]
  readonly targetMs?: number
  readonly warmupCount?: number
  readonly minSteadySamples?: number
  readonly actualRefreshMs?: number | null
  readonly frameRecords?: readonly FrameRecord[]
  readonly exclude?: readonly ExcludeCategory[]
  readonly untimed?: number
  readonly missingFrames?: number
  readonly pageErrors?: readonly string[]
  readonly maxInputAgeMs?: number
  readonly maxFreshnessAgeMs?: number
  readonly maxFirstResponseFrames?: number
}): EvaluationResult

export function comparePairedBlocks(
  baseSamples: readonly number[],
  candidateSamples: readonly number[],
  options?: { readonly absThresholdMs?: number; readonly relThreshold?: number },
): PairedComparison

export function createClockedInputSchedule(options: {
  readonly durationMs: number
  readonly intervalMs: number
}): ClockedInputSchedule
