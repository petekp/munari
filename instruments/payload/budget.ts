// Payload budget — the rule that turns an entry's measured size into pass or fail.
//
// Each entry has two sizes, judged apart: the chunks a page loads before the
// entry runs (loaded) and the chunks it reaches only through a dynamic
// import() (deferred). Summed, a deferred growth could hide in a loaded saving.
// A size fails on either of two checks:
//
// - Growth: it measures more than GROWTH_ALLOWANCE_BYTES over the same size
//   at the base commit, the main commit the change sits on. A commit between
//   the base and the measured commit can raise one size's allowance with a
//   line `payload-growth: <entry> <loaded|deferred> +<bytes>`.
// - Ceiling: it measures over its ceiling in budgets.json, a fixed number of
//   bytes that a growth line never lifts.
//
// The fault: until 2026-12-20 each size's limit was its recorded size in
// budgets.json plus a headroom, most headrooms were 0, and a size more than
// 100 B under its record failed until it was recorded. Of main's
// first-parent commits dated 12-13 to 12-20, through feb98d3a, 60 edited
// budgets.json, 31 of them beside library source, and the median raise of
// one size was 111 B. Open pull requests then conflicted on that file, and
// a landing could fail another pull request that had passed. A growth judged against the change's own base belongs to that
// change alone, and a saving already lowers every later base.
//
// Ownership: run.mjs measures and finds the base (baseSizes.ts); this module
// parses budgets.json, saved sizes and growth lines, and judges each size.

// A static import of the video draw code, which loads on demand, adds 993 B
// to the loaded size of dynamicDriver in CI at 2cfe050f (2026-12-20), and
// the growth check must fail it. The median raise of one size from 12-13 to
// 12-20 was 111 B, so most of those changes pass with no line.
export const GROWTH_ALLOWANCE_BYTES = 512

export const LOADS = ['loaded', 'deferred'] as const
export type Load = (typeof LOADS)[number]
export type EntrySizes = Record<Load, number>
export type Sizes = Record<string, EntrySizes>

/** The sizes one gate run measured, as run.mjs saves them for later runs to compare against. */
export interface SavedSizes {
  commit: string
  platform: string
  node: string
  zlib: string
  sizes: Sizes
}

// JSON.parse returns any. These types say every field may be missing, and
// each is checked before use.
type StoredEntries = Readonly<Record<string, Readonly<Partial<Record<Load, number>>> | null>> | null | undefined
interface StoredSavedSizes {
  readonly commit?: string
  readonly platform?: string
  readonly node?: string
  readonly zlib?: string
  readonly sizes?: StoredEntries
}

const isBytes = (bytes: number | undefined): bytes is number => bytes !== undefined && Number.isInteger(bytes) && bytes >= 0

function parseEntrySizes(stored: StoredEntries, what: string): Sizes {
  if (!stored) throw new Error(`payload: ${what} is not an object of entries`)
  return Object.fromEntries(Object.entries(stored).map(([name, entry]) => {
    const size = (load: Load): number => {
      const bytes = entry?.[load]
      if (!isBytes(bytes)) throw new Error(`payload: ${what} needs a ${load} size of whole bytes for ${name}`)
      return bytes
    }
    return [name, { loaded: size('loaded'), deferred: size('deferred') }]
  }))
}

/** budgets.json's text: a loaded and a deferred ceiling of whole bytes for every entry; throws naming the first entry without one. */
export function parseCeilings(text: string): Sizes {
  const stored: StoredEntries = JSON.parse(text)
  return parseEntrySizes(stored, 'budgets.json')
}

/** A saved sizes file's text; throws naming what is missing. */
export function parseSavedSizes(text: string): SavedSizes {
  const stored: StoredSavedSizes | null = JSON.parse(text)
  const field = (name: 'commit' | 'platform' | 'node' | 'zlib'): string => {
    const value = stored?.[name]
    if (!value) throw new Error(`payload: the saved sizes name no ${name}`)
    return value
  }
  const sizes = parseEntrySizes(stored?.sizes, 'the saved sizes')
  if (Object.keys(sizes).length === 0) throw new Error('payload: the saved sizes hold no entry')
  return { commit: field('commit'), platform: field('platform'), node: field('node'), zlib: field('zlib'), sizes }
}

/** Why saved sizes cannot serve as the base `commit` for a run on Node `runningNode` and `runningPlatform`, or null when they can. */
export function savedSizesProblem(saved: SavedSizes, commit: string, runningNode: string, runningPlatform: string): string | null {
  if (saved.commit !== commit) return `they belong to ${saved.commit}, not ${commit}`
  const major = (version: string) => version.split('.')[0]
  if (major(saved.node) !== major(runningNode)) return `they were measured on Node ${saved.node}, and gzip bytes differ between Node majors (nodeParity.ts)`
  if (saved.platform !== runningPlatform) return `they were measured on ${saved.platform}, and gzip bytes of the same source differ by tens of bytes between platforms (README)`
  return null
}

const sizeKey = (entry: string, load: Load) => `${entry} ${load}`
const GROWTH_LINE_START = /^payload-growth:/
const GROWTH_LINE = /^payload-growth:\s+(\S+)\s+(loaded|deferred)\s+\+(\d+)\s*$/

/**
 * The growth lines in the messages of the commits between the base and the measured commit.
 * `accepted` maps `<entry> <load>` to the largest growth a line accepts for it.
 * `problems` names each line that starts with `payload-growth:` but does not parse, or names no entry.
 */
export function parseGrowthLines(messages: string, entryNames: readonly string[]) {
  const accepted = new Map<string, number>()
  const problems: string[] = []
  for (const raw of messages.split('\n')) {
    const line = raw.trim()
    if (!GROWTH_LINE_START.test(line)) continue
    const match = GROWTH_LINE.exec(line)
    const [, entry, load, bytes] = match ?? []
    if (entry === undefined || (load !== 'loaded' && load !== 'deferred') || bytes === undefined) {
      problems.push(`"${line}" is not "payload-growth: <entry> <loaded|deferred> +<bytes>"`)
      continue
    }
    if (!entryNames.includes(entry)) {
      problems.push(`"${line}" names ${entry}, which is no payload entry`)
      continue
    }
    const key = sizeKey(entry, load)
    accepted.set(key, Math.max(accepted.get(key) ?? 0, Number(bytes)))
  }
  return { accepted, problems }
}

export interface SizeInput {
  entry: string
  load: Load
  measuredBytes: number
  /** The same size at the base commit, or null when the base has no such entry. */
  baseBytes: number | null
  ceilingBytes: number
  /** The growth lines' accepted growths, keyed `<entry> <load>`. */
  accepted: ReadonlyMap<string, number>
}

/** One size's verdict: its growth over the base, the growth it may have, and each check it fails. */
export function judgeSize({ entry, load, measuredBytes, baseBytes, ceilingBytes, accepted }: SizeInput) {
  const label = sizeKey(entry, load)
  for (const [field, bytes] of Object.entries({ measuredBytes, ceilingBytes, baseBytes: baseBytes ?? 0 })) {
    if (!isBytes(bytes)) throw new Error(`payload: ${label}'s ${field} is ${bytes}, not a whole number of bytes`)
  }
  const growthBytes = baseBytes === null ? null : measuredBytes - baseBytes
  const allowanceBytes = Math.max(GROWTH_ALLOWANCE_BYTES, accepted.get(label) ?? 0)
  const failures: string[] = []
  if (growthBytes !== null && growthBytes > allowanceBytes) {
    failures.push(`${label} grew ${growthBytes} B over the base, more than the ${allowanceBytes} B allowed`)
  }
  if (measuredBytes > ceilingBytes) failures.push(`${label} measures ${measuredBytes} B, over its ceiling of ${ceilingBytes} B`)
  return { label, measuredBytes, baseBytes, growthBytes, allowanceBytes, ceilingBytes, failures }
}
