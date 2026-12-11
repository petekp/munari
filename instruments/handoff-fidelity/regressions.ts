// Regression list — every handoff that passed in an earlier report of the
// gate and fails now.
//
// The law: a handoff passed before and fails now is listed, whichever rows
// the change was meant to touch. A handoff that passed before and is missing
// now is listed too, and so is a recording that now cannot be recorded. A handoff is matched by its recording's
// name, its position in the recording and its label.
//
// The fault it exists for: fa0a85cf drew an empty texel row of the root
// Surface black (fixture/root/offset-half, 680 px at Δ255). The run on that
// commit printed the row, but the delegate read only the rows the change
// targeted, and the rerun covered only `whole` (2026-12-05).
//
// run.mjs reads and writes the reports; this module only compares them and
// merges the baseline the next run compares against.

import { passesUnder, pixelsPassed, type Report, type ReportHandoff, type ReportRow, type Verdict } from './report.ts'
import { runOnHolds } from './runOn.ts'

export interface Regression {
  readonly where: string
  /**
   * Why it fails now: pixels differ, lifted content did not stop one frame of
   * travel forward, landed content did not run on one frame of travel
   * (runOn.ts), the selection step's page showed no selection to
   * except (report.ts handoffPassed), the recording failed, or the run
   * recorded the recording without this handoff.
   */
  readonly failure: 'pixels' | 'stop' | 'run-on' | 'no-selection' | 'unrecorded' | 'missing'
  /** The worst differing pixel count now, or null when nothing was recorded for it. */
  readonly pixels: number | null
  readonly maxDelta: number | null
}

export interface RegressionList {
  readonly regressions: readonly Regression[]
  /** Handoffs this run judged that the earlier report also judged. */
  readonly compared: number
  /** Recordings this run made that the earlier report does not have. */
  readonly unmatched: readonly string[]
}

const handoffKey = (row: ReportRow, index: number, label: string) => `${row.name} #${index + 1} ${label}`

function passedBefore(row: ReportRow, verdict: Verdict): Map<string, boolean> {
  return new Map((row.handoffs ?? []).map((handoff, index) => [handoffKey(row, index, handoff.label), passesUnder(verdict)(handoff)]))
}

const failureOf = (handoff: ReportHandoff): 'pixels' | 'stop' | 'run-on' | 'no-selection' => {
  if (!pixelsPassed(handoff)) return 'pixels'
  if (handoff.stop !== undefined && !runOnHolds(handoff.stop)) return 'stop'
  if (!(handoff.runOn ?? []).every(runOnHolds)) return 'run-on'
  return 'no-selection'
}

export function findRegressions(previous: Report, current: Report): RegressionList {
  if (previous.fault !== null) throw new Error(`The earlier report was recorded under fault ${previous.fault}`)
  if (previous.window !== current.window) throw new Error(`The earlier report judged ${previous.window} frames per handoff and this run ${current.window}`)
  if (previous.verdict !== current.verdict) throw new Error(`The earlier report's verdict was ${previous.verdict} and this run's is ${current.verdict}`)
  const passes = passesUnder(current.verdict)
  const before = new Map(previous.rows.map((row) => [row.name, row]))
  const regressions: Regression[] = []
  const unmatched: string[] = []
  let compared = 0
  for (const row of current.rows) {
    const earlier = before.get(row.name)
    if (!earlier) {
      unmatched.push(row.name)
      continue
    }
    const passed = passedBefore(earlier, current.verdict)
    if (row.error) {
      if ([...passed.values()].some(Boolean)) regressions.push({ where: `${row.name} recording`, failure: 'unrecorded', pixels: null, maxDelta: null })
      continue
    }
    const seen = new Set<string>()
    for (const [index, handoff] of (row.handoffs ?? []).entries()) {
      const where = handoffKey(row, index, handoff.label)
      seen.add(where)
      if (!passed.has(where)) continue
      compared++
      if (passed.get(where) && !passes(handoff)) {
        const failure = failureOf(handoff)
        regressions.push({ where, failure, pixels: handoff.worst.pixels, maxDelta: handoff.worst.maxDelta ?? null })
      }
    }
    for (const [where, pass] of passed) {
      if (pass && !seen.has(where)) regressions.push({ where, failure: 'missing', pixels: null, maxDelta: null })
    }
  }
  return { regressions, compared, unmatched }
}

/** One line saying how a regressed handoff fails now. */
export function describeRegression({ where, failure, pixels, maxDelta }: Regression): string {
  if (failure === 'pixels') return `${where}: ${pixels} px differ (max channel delta ${maxDelta})`
  if (failure === 'stop') return `${where}: the lifted content did not stop one frame of travel forward`
  if (failure === 'run-on') return `${where}: the landed content did not run on one frame of travel into each page frame after the landing`
  if (failure === 'no-selection') return `${where}: no pixel differs, but the page showed no selection before the lift, so the highlight exception had nothing to except`
  if (failure === 'missing') return `${where}: the run recorded the recording without this handoff`
  return `${where}: recording failed`
}

/**
 * The baseline after this run: each recording this run made replaces the
 * baseline's, except that a handoff that regressed keeps its passing entry,
 * so the next run lists it again. A recording with a regression the run
 * could not record handoff by handoff (it failed, or a passing handoff is
 * missing) keeps the baseline's recording whole.
 */
export function mergeBaseline(baseline: Report | null, current: Report): Report {
  const rows = new Map((baseline?.rows ?? []).map((row) => [row.name, row]))
  for (const row of current.rows) {
    const earlier = rows.get(row.name)
    if (!earlier) {
      rows.set(row.name, row)
      continue
    }
    const { regressions } = findRegressions({ ...current, fault: null, rows: [earlier] }, { ...current, rows: [row] })
    if (regressions.some((regression) => regression.failure === 'unrecorded' || regression.failure === 'missing')) continue
    const regressed = new Set(regressions.map((regression) => regression.where))
    const kept = earlier.handoffs ?? []
    rows.set(row.name, {
      ...row,
      handoffs: (row.handoffs ?? []).map((handoff, index) => (regressed.has(handoffKey(row, index, handoff.label)) ? kept[index] ?? handoff : handoff)),
    })
  }
  return { ...current, rows: [...rows.values()] }
}
