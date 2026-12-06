// Fault verdict — whether a gate run under a deliberate fault caught it.
//
// The law: a fault is caught on a recording when, for each step and direction
// it names, some handoff fails under the fault, and every handoff it names
// passed in a clean report of the same recording. A handoff that already fails
// without the fault fails with it too, so its failure under the fault proves
// nothing. A fault that acts on the corner ramp (`acts`) is caught only by
// failing pixels on the ramp, in the worst frame, and one that acts after a
// focused field only by failing pixels on the content painted after it. One
// that acts off the ramp is caught by failing pixels off the ramp and off the
// content after a focused field, including outside the Surface, so only the
// clean pass of the same handoff rules out an unrelated cause.
//
// run.mjs records and writes the reports; this module only reads them.

import { handoffPassed, type Report, type ReportHandoff, type ReportRow } from './report.ts'

export interface FaultDefinition {
  readonly entries: readonly string[]
  readonly engines: readonly string[]
  readonly trips: readonly (readonly [step: string, direction: string])[]
  /** Where the fault changes pixels: on the corner ramp, off it, or on content painted after a focused field. */
  readonly acts?: 'ramp' | 'interior' | 'caret'
}

export interface FaultVerdict {
  /** Recordings on an entry and engine the fault reaches. */
  readonly reached: number
  /** Recordings and steps where no named handoff failed under the fault. */
  readonly missed: readonly string[]
  /** Recordings that failed to record under the fault. */
  readonly unrecorded: readonly string[]
  /** Recordings and steps that the clean report does not show passing. */
  readonly notClean: readonly string[]
}

const named = (row: ReportRow | undefined, step: string, direction: string) =>
  (row?.handoffs ?? []).filter((handoff) => handoff.label.startsWith(`${step} ${direction}`))

function failsWhereFaultActs(handoff: ReportHandoff, acts: FaultDefinition['acts']): boolean {
  if (handoffPassed(handoff)) return false
  const onRamp = handoff.worst.onRamp ?? 0
  if (acts === 'ramp') return onRamp > 0
  if (acts === 'interior') return handoff.worst.pixels - onRamp - (handoff.worst.afterField ?? 0) > 0
  if (acts === 'caret') return (handoff.worst.afterField ?? 0) > 0
  return true
}

export function judgeFault(definition: FaultDefinition, faulted: Report, clean: Report): FaultVerdict {
  if (clean.fault !== null) throw new Error(`The clean report was recorded under fault ${clean.fault}`)
  if (clean.window !== faulted.window) throw new Error(`The clean report judged ${clean.window} frames per handoff and this run ${faulted.window}`)
  const cleanRows = new Map(clean.rows.map((row) => [row.name, row]))
  const reached = faulted.rows.filter((row) => definition.entries.includes(row.entry) && definition.engines.includes(row.engine))
  const missed: string[] = []
  const notClean: string[] = []
  for (const row of reached) {
    if (row.error) continue
    const cleanRow = cleanRows.get(row.name)
    for (const [step, direction] of definition.trips) {
      const where = `${row.name} ${step} ${direction}`
      if (!named(row, step, direction).some((handoff) => failsWhereFaultActs(handoff, definition.acts))) missed.push(where)
      const before = named(cleanRow, step, direction)
      const cleanPassed = !cleanRow?.error && before.length > 0 && before.every(handoffPassed)
      if (!cleanPassed) notClean.push(where)
    }
  }
  return { reached: reached.length, missed, unrecorded: reached.filter((row) => row.error).map((row) => row.name), notClean }
}
