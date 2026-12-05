// Regression list — every handoff that passed in an earlier report of the
// gate and fails now.
//
// The law: a handoff passed before and fails now is listed, whichever rows
// the change was meant to touch, and a recording that passed before and now
// cannot be recorded is listed too. A handoff is matched by its recording's
// name, its position in the recording and its label.
//
// The fault it exists for: fa0a85cf drew an empty texel row of the root
// Surface black (fixture/root/offset-half, 680 px at Δ255). The run on that
// commit printed the row, but the delegate read only the rows the change
// targeted, and the rerun covered only `whole` (2026-12-05).
//
// run.mjs reads and writes the reports; this module only compares them and
// merges the baseline the next run compares against.

import type { Report, ReportRow } from './report.ts'

export interface Regression {
  readonly where: string
  /** The worst differing pixel count now, or null when the recording failed. */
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

function passedBefore(row: ReportRow): Map<string, boolean> {
  return new Map((row.handoffs ?? []).map((handoff, index) => [handoffKey(row, index, handoff.label), handoff.worst.pixels === 0]))
}

export function findRegressions(previous: Report, current: Report): RegressionList {
  if (previous.fault !== null) throw new Error(`The earlier report was recorded under fault ${previous.fault}`)
  if (previous.window !== current.window) throw new Error(`The earlier report judged ${previous.window} frames per handoff and this run ${current.window}`)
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
    const passed = passedBefore(earlier)
    if (row.error) {
      if ([...passed.values()].some(Boolean)) regressions.push({ where: `${row.name} recording`, pixels: null, maxDelta: null })
      continue
    }
    for (const [index, handoff] of (row.handoffs ?? []).entries()) {
      const where = handoffKey(row, index, handoff.label)
      if (!passed.has(where)) continue
      compared++
      if (passed.get(where) && handoff.worst.pixels > 0) regressions.push({ where, pixels: handoff.worst.pixels, maxDelta: handoff.worst.maxDelta ?? null })
    }
  }
  return { regressions, compared, unmatched }
}

/**
 * The baseline after this run: each recording this run made replaces the
 * baseline's, except one that regressed against the baseline, which keeps
 * its passing recording so the next run lists the regression again.
 */
export function mergeBaseline(baseline: Report | null, current: Report): Report {
  const rows = new Map((baseline?.rows ?? []).map((row) => [row.name, row]))
  for (const row of current.rows) {
    const earlier = rows.get(row.name)
    const regressed = earlier && findRegressions({ ...current, fault: null, rows: [earlier] }, { ...current, rows: [row] }).regressions.length > 0
    if (!regressed) rows.set(row.name, row)
  }
  return { ...current, rows: [...rows.values()] }
}
