// Payload budget — the rule that turns a measured entry size into pass or fail.
//
// budgets.json records two sizes for each entry, each with its own headroom:
// the chunks a page loads before the entry runs (loaded) and the chunks it
// reaches only through a dynamic import() (deferred). A page pays for a
// deferred chunk when it first uses that feature, so deferred bytes are budgeted
// too, but apart: summed with the loaded bytes, a deferred growth could hide in
// a loaded saving. Each size's limit is its recorded size plus its headroom,
// and a size fails above its limit. It also fails when it measures more than
// SHRINK_SLACK_BYTES under its recorded size, until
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

export const LOADS = ['loaded', 'deferred'] as const
export type Load = (typeof LOADS)[number]
export type EntryBudgets = Record<Load, RecordedBudget>

interface StoredSize {
  readonly recordedBytes?: number
  readonly headroomBytes?: number
}

/** budgets.json's text, with a loaded and a deferred budget of whole bytes for every entry; throws naming the first entry without one. */
export function parseBudgets(text: string): Record<string, EntryBudgets> {
  // JSON.parse returns any; every field it is typed with is checked below before use.
  const stored: Readonly<Record<string, Partial<Record<Load, StoredSize>> | null>> = JSON.parse(text)
  return Object.fromEntries(Object.entries(stored).map(([name, entry]) => {
    const size = (load: Load): RecordedBudget => {
      const { recordedBytes, headroomBytes } = entry?.[load] ?? {}
      if (recordedBytes === undefined || headroomBytes === undefined || !Number.isInteger(recordedBytes) || !Number.isInteger(headroomBytes)) {
        throw new Error(`payload: budgets.json needs a ${load} budget of whole bytes for ${name}`)
      }
      return { recordedBytes, headroomBytes }
    }
    return [name, { loaded: size('loaded'), deferred: size('deferred') }]
  }))
}

/** The budgets with each size that measured more than SHRINK_SLACK_BYTES under its recorded size recorded at its measured size; no size rises. */
export function recordShrinks(
  budgets: Readonly<Record<string, EntryBudgets>>,
  measured: Readonly<Record<string, Readonly<Record<Load, number>>>>,
): Record<string, EntryBudgets> {
  return Object.fromEntries(Object.entries(budgets).map(([name, entry]) => {
    const record = (load: Load): RecordedBudget => {
      const bytes = measured[name]?.[load]
      const budget = entry[load]
      return bytes !== undefined && budget.recordedBytes - bytes > SHRINK_SLACK_BYTES ? { ...budget, recordedBytes: bytes } : budget
    }
    return [name, { loaded: record('loaded'), deferred: record('deferred') }]
  }))
}
