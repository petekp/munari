// Payload budget — the rule that turns a measured entry size into pass or fail.
//
// budgets.json records each entry's measured gzip size and its headroom, and
// the limit is their sum. An entry fails above its limit. It also fails when
// it measures more than SHRINK_SLACK_BYTES under its recorded size, until
// `npm run gate:payload -- --record` lowers the recorded size, and with it the
// limit: a saving that is not recorded becomes room for later growth that no
// one approved. Raising a recorded size or a headroom is an edit to
// budgets.json, and needs the owner's yes (AGENTS.md, Performance and weight).
//
// A change in what an entry imports moves its size by far more than any
// headroom (instruments/payload/README.md).

// On the gpuSurface entry, 22 of the 24 commits that shrank it between
// be1c3e96 and 1a9647c4 (146 commits that touch packages/) shrank it by
// 37 B or less; 100 B fails only the 407 B pixel-snap refactor among them.
export const SHRINK_SLACK_BYTES = 100

export interface EntryBudget {
  name: string
  measuredBytes: number
  recordedBytes: number
  headroomBytes: number
}

export type EntryVerdict = 'ok' | 'over' | 'shrunk'

export function judgeEntry({ name, measuredBytes, recordedBytes, headroomBytes }: EntryBudget) {
  for (const [field, bytes] of Object.entries({ measuredBytes, recordedBytes, headroomBytes })) {
    if (!Number.isInteger(bytes) || bytes < 0) throw new Error(`payload: ${name}'s ${field} is ${bytes}, not a whole number of bytes`)
  }
  const limitBytes = recordedBytes + headroomBytes
  const verdict: EntryVerdict = measuredBytes > limitBytes ? 'over' : recordedBytes - measuredBytes > SHRINK_SLACK_BYTES ? 'shrunk' : 'ok'
  return { name, measuredBytes, recordedBytes, headroomBytes, limitBytes, leftBytes: limitBytes - measuredBytes, verdict }
}

export interface RecordedBudget {
  recordedBytes: number
  headroomBytes: number
}

/** The budgets with each entry that measured more than SHRINK_SLACK_BYTES under its recorded size recorded at its measured size; no entry rises. */
export function recordShrinks(
  budgets: Readonly<Record<string, RecordedBudget>>,
  measured: Readonly<Record<string, number>>,
): Record<string, RecordedBudget> {
  return Object.fromEntries(Object.entries(budgets).map(([name, budget]) => {
    const bytes = measured[name]
    return [name, bytes !== undefined && budget.recordedBytes - bytes > SHRINK_SLACK_BYTES ? { ...budget, recordedBytes: bytes } : budget]
  }))
}
