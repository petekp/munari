// Fault verdict — whether a gate run under a deliberate fault caught it.
//
// The law: a fault is caught on a recording when, for each step and direction
// it names, some handoff fails under the fault, and every handoff it names
// passed in a clean report of the same recording. A handoff that already fails
// without the fault fails with it too, so its failure under the fault proves
// nothing. half-pixel names selection on both engines, and the snapDOM
// selection rows already differed by 7,974 px Δ76 at DPR 2 with no fault
// served (2026-12-05), so they counted as caught whether or not the gate saw
// the shift.
//
// run.mjs records and writes the reports; this module only reads them.

export interface ReportHandoff {
  readonly label: string
  readonly worst: { readonly pixels: number }
}

export interface ReportRow {
  readonly name: string
  readonly entry: string
  readonly engine: string
  readonly error?: string
  readonly handoffs?: readonly ReportHandoff[]
}

export interface Report {
  readonly fault: string | null
  readonly window: number
  readonly rows: readonly ReportRow[]
}

export interface FaultDefinition {
  readonly entries: readonly string[]
  readonly engines: readonly string[]
  readonly trips: readonly (readonly [step: string, direction: string])[]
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
      if (!named(row, step, direction).some((handoff) => handoff.worst.pixels > 0)) missed.push(where)
      const before = named(cleanRow, step, direction)
      const cleanPassed = !cleanRow?.error && before.length > 0 && before.every((handoff) => handoff.worst.pixels === 0)
      if (!cleanPassed) notClean.push(where)
    }
  }
  return { reached: reached.length, missed, unrecorded: reached.filter((row) => row.error).map((row) => row.name), notClean }
}
