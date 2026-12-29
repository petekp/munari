// Plume opening — what plays before a visitor writes, and how it gives way.
//
// The law: the opening is never the field's own text. It shares the mirror and
// the capture, so its letters leave the way typed ones do, but the field stays
// empty beside it. When the visitor starts, the opening and its smoke fade out
// together and the caret comes up on empty paper. The fault, on an iPhone on
// 2026-12-28: the opening was the field's text, so a tap put the caret among
// its fading letters. Sending those letters to smoke at the tap was no
// better: grains keep a letter's shape for about a second.
//
// Ownership: this module owns what plays and when a letter is written or
// leaves. Plume.tsx owns the ledger these units live in.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { OPEN_HOLD, reconcileUnits, type PlumeReleaseUnit, type TimedUnit, type UnitPhase } from './plumeLaw'
import { OPENING, plumeTuning, type PlumeTuning } from './plumeTuning'

export interface TextLedger {
  readonly value: string
  readonly units: readonly TimedUnit[]
  readonly nextId: number
}

const SAYS_WHAT_IT_DOES = 'Type something.\nIt turns to smoke.'

interface OpeningPlan {
  readonly texts: readonly string[]
  /** Letters appear one at a time, as if typed. */
  readonly writes: boolean
  /** Wait after the last letter leaves before the next text, in ms. */
  readonly gapMs: number
  /** The last text stays solid until the visitor starts. */
  readonly rests: boolean
}

/** Grains keep a letter's shape for about this long after it leaves. */
const UNREADABLE_MS = 2000

const PLANS = {
  vanish: { texts: [OPENING], writes: false, gapMs: 0, rests: false },
  writer: { texts: [OPENING, SAYS_WHAT_IT_DOES], writes: true, gapMs: 700, rests: false },
  invite: { texts: [SAYS_WHAT_IT_DOES, SAYS_WHAT_IT_DOES], writes: false, gapMs: UNREADABLE_MS, rests: true },
} satisfies Readonly<Record<string, OpeningPlan>>

/** Temporary: `?start=vanish`, `writer` or `invite` picks an opening to compare. */
const openingPlan: OpeningPlan | null = requestedPlan(new URLSearchParams(window.location.search).get('start'))

function requestedPlan(name: string | null): OpeningPlan | null {
  if (name === 'vanish' || name === 'writer' || name === 'invite') return PLANS[name]
  return null
}

interface Opening {
  readonly round: number
  /** The visitor has started, so the opening fades out. */
  readonly leaving: boolean
  /** Nothing of the opening can be read any more, so the field takes over. */
  readonly over: boolean
  /** What the visitor typed while the opening fades. */
  readonly typed: string
}

const FIRST_ROUND: Opening = { round: 0, leaving: false, over: false, typed: '' }

/** The opening's fade once the visitor starts (plume.css). */
const LEAVE_FADE_MS = 200
/** The fade of a letter on a page with no capture (plume.css). */
const PLAIN_FADE_MS = 900

function openingUnits(
  plan: OpeningPlan, round: number, unit: PlumeReleaseUnit, holdMs: number, nextId: number,
): TextLedger {
  const value = plan.texts[round] ?? ''
  const staysSolid = plan.rests && round === plan.texts.length - 1
  return { value, ...reconcileUnits([], value, unit, performance.now(), plan.writes || staysSolid ? OPEN_HOLD : holdMs, nextId) }
}

function isUnwritten(plan: OpeningPlan, unit: TimedUnit): boolean {
  return plan.writes && unit.releaseAt === OPEN_HOLD
}

/** How long the writer waits before the unit at `index`: uneven, with a rest between words and lines. */
function writingPause(value: string, units: readonly TimedUnit[], index: number): number {
  if (index === 0) return 450
  const gap = value.slice(units[index - 1]?.end ?? 0, units[index]?.start ?? 0)
  const uneven = (index * 37) % 5 * 11
  return 46 + uneven + (gap.includes('\n') ? 260 : gap === '' ? 0 : 70)
}

/** Write the next letter: it gets its hold from now. */
function writeUnit(units: readonly TimedUnit[], index: number, holdMs: number): readonly TimedUnit[] {
  const releaseAt = performance.now() + holdMs
  return units.map((unit, at) => at === index ? { ...unit, releaseAt } : unit)
}

export function firstLedger(): TextLedger {
  const { releaseUnit, holdMs } = plumeTuning
  if (openingPlan) return openingUnits(openingPlan, 0, releaseUnit, holdMs, 0)
  return { value: OPENING, ...reconcileUnits([], OPENING, releaseUnit, performance.now(), holdMs, 0) }
}

interface OpeningHost {
  readonly ledger: TextLedger
  readonly setLedger: React.Dispatch<React.SetStateAction<TextLedger>>
  readonly phaseOf: (unit: TimedUnit) => UnitPhase
  readonly clearSmoke: () => void
  readonly supported: boolean
  readonly tuning: PlumeTuning
  readonly field: React.RefObject<HTMLTextAreaElement | null>
  /** The open IME composition, whose text has no release time yet. */
  readonly composition: React.RefObject<object | null>
}

export function useOpening({ ledger, setLedger, phaseOf, clearSmoke, supported, tuning, field, composition }: OpeningHost) {
  const [opening, setOpening] = useState<Opening | null>(openingPlan ? FIRST_ROUND : null)

  const start = useCallback((round: number, next: PlumeTuning) => {
    if (!openingPlan) return
    const plan = openingPlan
    setLedger((current) => openingUnits(plan, round, next.releaseUnit, next.holdMs, current.nextId))
    setOpening({ ...FIRST_ROUND, round })
  }, [setLedger])

  const leave = useCallback(() => {
    setOpening((current) => current && !current.leaving ? { ...current, leaving: true } : current)
  }, [])
  const finish = useCallback(() => setOpening((current) => current && { ...current, over: true }), [])

  const leaving = opening?.leaving ?? false
  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(finish, LEAVE_FADE_MS)
    return () => window.clearTimeout(timer)
  }, [finish, leaving])

  // The field takes over before paint, so no frame shows neither text.
  useLayoutEffect(() => {
    if (!opening?.over) return
    const { typed } = opening
    if (opening.leaving) clearSmoke()
    setOpening(null)
    setLedger((current) => {
      const holdMs = composition.current ? OPEN_HOLD : tuning.holdMs
      return { value: typed, ...reconcileUnits([], typed, tuning.releaseUnit, performance.now(), holdMs, current.nextId) }
    })
  }, [clearSmoke, composition, opening, setLedger, tuning.holdMs, tuning.releaseUnit])

  const nextToWrite = opening && !leaving && openingPlan?.writes
    ? ledger.units.findIndex((unit) => unit.releaseAt === OPEN_HOLD) : -1
  useEffect(() => {
    if (nextToWrite < 0) return
    const timer = window.setTimeout(() => {
      setLedger((current) => ({ ...current, units: writeUnit(current.units, nextToWrite, tuning.holdMs) }))
    }, writingPause(ledger.value, ledger.units, nextToWrite))
    return () => window.clearTimeout(timer)
  }, [ledger.units, ledger.value, nextToWrite, setLedger, tuning.holdMs])

  const round = opening?.round ?? 0
  const allLeft = opening !== null && ledger.units.every((unit) =>
    unit.releaseAt !== OPEN_HOLD && phaseOf(unit) !== 'held')
  useEffect(() => {
    if (!openingPlan || !allLeft || leaving) return
    const hasNext = round + 1 < openingPlan.texts.length
    const pause = Math.max(hasNext ? openingPlan.gapMs : UNREADABLE_MS, supported ? 0 : PLAIN_FADE_MS)
    const timer = window.setTimeout(() => {
      if (hasNext) start(round + 1, tuning)
      else finish()
    }, pause)
    return () => window.clearTimeout(timer)
  }, [allLeft, finish, leaving, round, start, supported, tuning])

  // Focus the page takes on load (plumeFocus.ts, whose effect runs before this
  // one) and focus that returns with the window are not the visitor starting.
  const loaded = useRef(false)
  const holdsFocus = useRef(false)
  useEffect(() => {
    loaded.current = true
    holdsFocus.current = document.activeElement === field.current
    return () => { loaded.current = false }
  }, [field])
  const noteFocus = useCallback(() => {
    if (!holdsFocus.current && loaded.current) leave()
    holdsFocus.current = true
  }, [leave])
  const noteBlur = useCallback(() => {
    holdsFocus.current = document.activeElement === field.current
  }, [field])

  const type = useCallback((typed: string) => {
    setOpening((current) => current && { ...current, leaving: true, typed })
  }, [])
  const drop = useCallback(() => setOpening(null), [])
  /** Plays the opening again from its start, unless there is writing to replay. */
  const replay = useCallback((next: PlumeTuning, hasWriting: boolean) => {
    const plays = openingPlan !== null && (opening !== null || !hasWriting)
    if (plays) {
      clearSmoke()
      start(0, next)
    }
    return plays
  }, [clearSmoke, opening, start])

  const resting = openingPlan?.rests && round === openingPlan.texts.length - 1
  const caretAt = nextToWrite >= 0 ? nextToWrite - 1 : resting ? ledger.units.length - 1 : -1
  const caretAfter = opening ? ledger.units[caretAt]?.id : undefined
  return useMemo(() => {
    const plan = opening ? openingPlan : null
    const fadesIn = opening !== null && opening.round > 0 && !plan?.writes
    const arrival = fadesIn ? 'fades-in' : 'stands'
    return {
      leaves: leaving || undefined,
      /** The unit an opening draws its own caret after. */
      caretAfter,
      /** How the text on the page arrived, while the opening plays. */
      playing: opening ? arrival : undefined,
      /** What the visitor typed so far, while the opening plays. */
      typed: opening?.typed,
      placeholder: openingPlan && !opening ? 'Type here' : undefined,
      unwritten: plan ? (unit: TimedUnit) => isUnwritten(plan, unit) : undefined,
      leave, type, drop, replay, noteFocus, noteBlur,
    }
  }, [caretAfter, drop, leave, leaving, noteBlur, noteFocus, opening, replay, type])
}
