// Gate report — the shape of the report.json gate:handoff-fidelity writes,
// which the fault verdict and the regression list read back.

import type { Allowance } from './allowance.ts'
import { runOnHolds, type RunOn } from './runOn.ts'

export interface ReportHandoff {
  readonly label: string
  /**
   * The frame with the most differing pixels. `onRamp` counts those on a corner ramp, `afterField` those on content
   * painted after a focused field, `onEdge` those on a selected line's edge column, `onScaled` those on a scaled
   * image, `onTransformed` those on rotated or scaled content and `onMotion` those on content a linear translation moves,
   * where the page has them;
   * `interior` counts those on none of these.
   */
  readonly worst: { readonly pixels: number; readonly maxDelta?: number; readonly onRamp?: number; readonly afterField?: number; readonly onEdge?: number; readonly onScaled?: number; readonly onTransformed?: number; readonly onMotion?: number; readonly interior: number }
  /** On a step whose selection highlight is excepted, the pixels the page's selection covers. */
  readonly highlightPixels?: number
  /** The largest channel delta in any recorded frame. */
  readonly maxDelta?: number
  /** The residual difference a decision accepts on this handoff (allowance.ts). */
  readonly allowance?: Allowance
  /** On a lift of moving content, its travel into the page frame where it stopped (runOn.ts). */
  readonly stop?: RunOn
  /** On a landing of moving content, its travel between each of the page frames after it (runOn.ts). */
  readonly runOn?: readonly RunOn[]
}

export interface ReportRow {
  readonly name: string
  readonly entry: string
  readonly engine: string
  /** The steps the row's case runs, by name, as the case declares them. */
  readonly steps: readonly string[]
  /** The storage the recording's capture canvases got, read from their contexts (runContext.mjs). */
  readonly captureStorage: 'cpu' | 'gpu' | 'mixed' | 'none' | 'unread'
  readonly error?: string
  /** Whether the error is a recording refused as incomplete on every attempt (recordAttempts.ts). */
  readonly refused?: boolean
  /** Why each refused attempt was refused, in order. */
  readonly refusals?: readonly string[]
  readonly handoffs?: readonly ReportHandoff[]
}

const withinAllowance = ({ allowance, worst, maxDelta }: ReportHandoff): boolean =>
  allowance !== undefined && worst.pixels <= (allowance.pixels ?? Infinity) && (maxDelta ?? Infinity) <= allowance.levels

/** Whether no pixel differs, or the handoff's allowance accepts every frame. */
export const pixelsPassed = (handoff: ReportHandoff): boolean => handoff.worst.pixels === 0 || withinAllowance(handoff)

/**
 * A handoff passes when no pixel differs, or when its allowance accepts every
 * frame. On a step whose highlight is excepted, the page must also have shown
 * its selection: with none shown, nothing was left to except, and a selection
 * lost before the lift would pass. Moving content that a lift stops must make
 * its last move one frame of travel forward, and moving content that lands
 * must run on one frame of travel into each of the page frames after it.
 */
export const handoffPassed = (handoff: ReportHandoff): boolean =>
  pixelsPassed(handoff) && handoff.highlightPixels !== 0 && (handoff.stop === undefined || runOnHolds(handoff.stop)) && (handoff.runOn ?? []).every(runOnHolds)

/**
 * What a run judges. `pixels`: every handoff by handoffPassed. `recording`:
 * only that each recording was made, on a software adapter whose raster cannot
 * match the page (runContext.mjs verdictFor, decisions.md #112).
 */
export type Verdict = 'pixels' | 'recording'

/** Whether a recorded handoff passes under a run's verdict. */
export const passesUnder = (verdict: Verdict) => (handoff: ReportHandoff): boolean =>
  verdict === 'recording' || handoffPassed(handoff)

/**
 * The counts the gate's summary line prints. A row that did not record counts
 * once as unrecorded, and none of its handoffs are counted or judged.
 */
export const tallyReport = (rows: readonly ReportRow[], verdict: Verdict) => {
  const recorded = rows.filter((row) => row.error === undefined)
  const handoffs = recorded.flatMap((row) => row.handoffs ?? [])
  return {
    recordings: rows.length,
    unrecorded: rows.length - recorded.length,
    refused: rows.filter((row) => row.refused).length,
    refusedAttempts: rows.reduce((sum, row) => sum + (row.refusals?.length ?? 0), 0),
    handoffs: handoffs.length,
    failing: handoffs.filter((handoff) => !passesUnder(verdict)(handoff)).length,
  }
}

/**
 * The version of the report's shape. Raise it when a field the regression
 * list or the fault verdict reads is added, renamed or retyped, so a report
 * written before the change is never read as this shape (regressionReport.mjs).
 */
export const REPORT_FORMAT = 3

export interface Report {
  readonly format: typeof REPORT_FORMAT
  readonly fault: string | null
  readonly verdict: Verdict
  readonly window: number
  /** The browser's version string, as puppeteer reports it. */
  readonly browser: string
  /** The WebGPU adapter a page of the run got, or null without WebGPU (runContext.mjs). */
  readonly adapter: { readonly vendor: string; readonly architecture: string; readonly fallback: boolean } | null
  readonly rows: readonly ReportRow[]
}
