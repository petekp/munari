// Gate report — the shape of the report.json gate:handoff-fidelity writes,
// which the fault verdict and the regression list read back.

import type { Allowance } from './allowance.ts'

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
}

export interface ReportRow {
  readonly name: string
  readonly entry: string
  readonly engine: string
  /** The steps the row's case runs, by name, as the case declares them. */
  readonly steps: readonly string[]
  readonly error?: string
  /** Whether the error is a recording refused as incomplete on every attempt (recordAttempts.ts). */
  readonly refused?: boolean
  /** Why each refused attempt was refused, in order. */
  readonly refusals?: readonly string[]
  readonly handoffs?: readonly ReportHandoff[]
}

const withinAllowance = ({ allowance, worst, maxDelta }: ReportHandoff): boolean =>
  allowance !== undefined && worst.pixels <= (allowance.pixels ?? Infinity) && (maxDelta ?? Infinity) <= allowance.levels

/**
 * A handoff passes when no pixel differs, or when its allowance accepts every
 * frame. On a step whose highlight is excepted, the page must also have shown
 * its selection: with none shown, nothing was left to except, and a selection
 * lost before the lift would pass.
 */
export const handoffPassed = (handoff: ReportHandoff): boolean => (handoff.worst.pixels === 0 || withinAllowance(handoff)) && handoff.highlightPixels !== 0

export interface Report {
  readonly fault: string | null
  readonly window: number
  readonly rows: readonly ReportRow[]
}
