// Plume unit ledger — stable identity for words or characters across edits.
//
// The law: units that survive an edit keep their release time, while a
// changed or newly inserted unit gets a fresh hold. The selection before the
// edit and the caret after it fix where an edit happened: text after the
// caret is the untouched suffix, text before both is the untouched prefix,
// and every unit between them was just written. Inside an IME composition
// the written span runs to the composition's end, past a candidate's caret.
//
// The failure modes this prevents. 2026-08-30: position-derived keys make
// one insertion restart every later unit; in a 20-word line, inserting at the
// front would restart 19 unrelated timers. 2026-12-15: LCS over text alone
// paired a typed letter with an identical neighbour, so "e" typed before an
// evaporated "e" took its finished clock and never appeared while the old one
// re-inked ("h llo", "world|e" in the launch captures). Pairing by LCS inside
// the edit did the same to a replaced selection: typing "e" over an
// evaporated "Hello" took the old "e"'s finished clock, so the new letter
// never showed; bounded by the caret alone, the prefix did the same to "t"
// typed over a selected, evaporated "time". 2026-12-16: a candidate "Xome"
// over a selected "Some", caret after "X", left "ome" as untouched suffix,
// evaporating mid-composition. Ownership: this
// module owns text segmentation and time classification only. React owns
// state and the shader owns motion.

export type PlumeReleaseUnit = 'word' | 'character'

export interface TimedUnit {
  readonly id: string
  readonly text: string
  readonly start: number
  readonly end: number
  readonly releaseAt: number
}

export interface ReconciledUnits {
  readonly units: readonly TimedUnit[]
  readonly nextId: number
}

interface RawUnit {
  readonly text: string
  readonly start: number
  readonly end: number
}

export type UnitPhase = 'held' | 'pluming' | 'gone'

// One clock per grapheme cluster, not per code unit: an emoji with a skin-tone
// modifier releases as the single mark a reader sees, and a combining accent
// never leaves its letter behind. Segmenter is absent in older Safari, where
// code points are the closest available split.
function graphemes(value: string): readonly string[] {
  if (!('Segmenter' in Intl)) return Array.from(value)
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  return [...segmenter.segment(value)].map((segment) => segment.segment)
}

/** Find every releasable unit while retaining offsets into the textarea. */
export function splitUnits(value: string, unit: PlumeReleaseUnit): readonly RawUnit[] {
  const units: RawUnit[] = []
  if (unit === 'word') {
    for (const match of value.matchAll(/\S+/gu)) {
      const start = match.index
      units.push({ text: match[0], start, end: start + match[0].length })
    }
    return units
  }
  let start = 0
  for (const cluster of graphemes(value)) {
    const end = start + cluster.length
    if (!/^\s+$/u.test(cluster)) units.push({ text: cluster, start, end })
    start = end
  }
  return units
}

/** Keep the longest ordered set of exact units through an edit. */
function retainedPairs(
  previous: readonly TimedUnit[],
  next: readonly RawUnit[],
): ReadonlyMap<number, number> {
  const width = next.length + 1
  const table = new Uint16Array((previous.length + 1) * width)
  for (let left = previous.length - 1; left >= 0; left--) {
    for (let right = next.length - 1; right >= 0; right--) {
      const cell = left * width + right
      table[cell] =
        previous[left]?.text === next[right]?.text
          ? 1 + (table[(left + 1) * width + right + 1] ?? 0)
          : Math.max(
              table[(left + 1) * width + right] ?? 0,
              table[left * width + right + 1] ?? 0,
            )
    }
  }

  const pairs = new Map<number, number>()
  let left = 0
  let right = 0
  while (left < previous.length && right < next.length) {
    if (previous[left]?.text === next[right]?.text) {
      pairs.set(right, left)
      left++
      right++
    } else if (
      (table[(left + 1) * width + right] ?? 0) >=
      (table[left * width + right + 1] ?? 0)
    ) {
      left++
    } else {
      right++
    }
  }
  return pairs
}

/**
 * One textarea edit: the value it replaced and the span it wrote, from
 * where the selection started before it to the caret it left, or to the end
 * of an open composition. No text before the span changed.
 */
export interface TextEdit {
  readonly before: string
  /** Where the written text starts in both values. */
  readonly start: number
  /** Where the written text ends in the new value. */
  readonly end: number
}

function sharedPrefix(left: string, right: string, limit: number): number {
  let length = 0
  while (length < limit && left[length] === right[length]) length++
  return length
}

function sharedSuffix(left: string, right: string, limit: number): number {
  let length = 0
  while (length < limit && left[left.length - 1 - length] === right[right.length - 1 - length]) length++
  return length
}

/** Pair the units outside the edited span by offset; the span's own units are new. */
function editPairs(
  previous: readonly TimedUnit[],
  next: readonly RawUnit[],
  value: string,
  edit: TextEdit,
): ReadonlyMap<number, number> {
  const { before } = edit
  const end = Math.min(Math.max(edit.end, 0), value.length)
  const suffix = sharedSuffix(before, value, Math.min(before.length, value.length - end))
  const start = Math.min(Math.max(edit.start, 0), end)
  const prefix = sharedPrefix(before, value, Math.min(Math.min(before.length, value.length) - suffix, start))
  const shift = value.length - before.length
  const oldByStart = new Map(previous.map((unit, index) => [unit.start, index]))
  const pairs = new Map<number, number>()
  next.forEach((unit, index) => {
    const inPrefix = unit.end <= prefix
    const inSuffix = unit.start >= value.length - suffix
    const oldIndex = inPrefix ? oldByStart.get(unit.start) : inSuffix ? oldByStart.get(unit.start - shift) : undefined
    if (oldIndex !== undefined && previous[oldIndex]?.text === unit.text) pairs.set(index, oldIndex)
  })
  return pairs
}

/** Reconcile one textarea value without touching the textarea itself. */
export function reconcileUnits(
  previous: readonly TimedUnit[],
  value: string,
  unit: PlumeReleaseUnit,
  nowMs: number,
  holdMs: number,
  nextId: number,
  edit?: TextEdit,
): ReconciledUnits {
  const raw = splitUnits(value, unit)
  const retained = edit ? editPairs(previous, raw, value, edit) : retainedPairs(previous, raw)
  let id = nextId
  const units = raw.map((item, index): TimedUnit => {
    const oldIndex = retained.get(index)
    const old = oldIndex === undefined ? undefined : previous[oldIndex]
    if (old) {
      return { ...item, id: old.id, releaseAt: old.releaseAt }
    }
    const created: TimedUnit = {
      ...item,
      id: `plume-unit-${id}`,
      releaseAt: nowMs + holdMs,
    }
    id++
    return created
  })
  return { units, nextId: id }
}

/**
 * Text inside an open IME composition is not written yet: its units hold
 * with no release time until the composition ends. The candidate a writer is
 * still choosing must not evaporate, and a commit that keeps the shown text
 * fires no edit that would give it a clock.
 */
export const OPEN_HOLD = Number.POSITIVE_INFINITY

/** Give the units held for an open composition their hold from `nowMs`. */
export function armOpenUnits(
  units: readonly TimedUnit[],
  nowMs: number,
  holdMs: number,
): readonly TimedUnit[] {
  return units.map((unit) => unit.releaseAt === OPEN_HOLD ? { ...unit, releaseAt: nowMs + holdMs } : unit)
}

/**
 * Give every retained unit another full hold without changing its identity.
 * A unit inside an open composition stays open.
 */
export function rearmUnits(
  units: readonly TimedUnit[],
  nowMs: number,
  holdMs: number,
): readonly TimedUnit[] {
  return units.map((unit) => unit.releaseAt === OPEN_HOLD ? unit : { ...unit, releaseAt: nowMs + holdMs })
}

export function unitPhase(unit: TimedUnit, nowMs: number, durationMs: number): UnitPhase {
  if (nowMs < unit.releaseAt) return 'held'
  if (nowMs < unit.releaseAt + durationMs) return 'pluming'
  return 'gone'
}

/** The next moment React must change a DOM unit's phase. */
export function nextTimelineBoundary(
  units: readonly TimedUnit[],
  nowMs: number,
  durationMs: number,
): number | null {
  let next = Number.POSITIVE_INFINITY
  for (const unit of units) {
    if (unit.releaseAt > nowMs) next = Math.min(next, unit.releaseAt)
    const goneAt = unit.releaseAt + durationMs
    if (goneAt > nowMs) next = Math.min(next, goneAt)
  }
  return Number.isFinite(next) ? next : null
}
