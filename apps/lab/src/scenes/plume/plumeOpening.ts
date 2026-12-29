// Plume opening — what plays before a visitor writes, and how it gives way.
//
// The law: the opening is never the field's own text. It shares the mirror and
// the capture, so its letters leave the way typed ones do, but the field stays
// empty beside it. A press, a key or a screen reader's focus sends every letter
// still standing to smoke, and the caret appears once the last has left. The
// fault, on an iPhone on 2026-12-28: the opening was the field's text, so a tap
// put the caret among its fading letters.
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

const PLANS = {
  vanish: { texts: [OPENING], writes: false, gapMs: 0, rests: false },
  writer: { texts: [OPENING, SAYS_WHAT_IT_DOES], writes: true, gapMs: 700, rests: false },
  invite: { texts: [SAYS_WHAT_IT_DOES, SAYS_WHAT_IT_DOES, SAYS_WHAT_IT_DOES], writes: false, gapMs: 3600, rests: true },
} satisfies Readonly<Record<string, OpeningPlan>>

/** Temporary: `?start=vanish`, `writer` or `invite` picks an opening to compare. */
const openingPlan: OpeningPlan | null = requestedPlan(new URLSearchParams(window.location.search).get('start'))

function requestedPlan(name: string | null): OpeningPlan | null {
  if (name === 'vanish' || name === 'writer' || name === 'invite') return PLANS[name]
  return null
}

interface Opening {
  readonly round: number
  /** The visitor has started, so the letters still standing leave now. */
  readonly leaving: boolean
  /** What the visitor typed while the last letters leave. */
  readonly typed: string
}

const FIRST_ROUND: Opening = { round: 0, leaving: false, typed: '' }

/** A letter that has not left this long after the visitor starts is dropped. */
const LEAVE_LIMIT_MS = 300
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

/** Every letter that shows and has not left yet leaves now. */
function leaveNow(plan: OpeningPlan, units: readonly TimedUnit[]): readonly TimedUnit[] {
  const now = performance.now()
  return units.map((unit) => isUnwritten(plan, unit) || unit.releaseAt <= now ? unit : { ...unit, releaseAt: now })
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
  readonly supported: boolean
  readonly tuning: PlumeTuning
  readonly field: React.RefObject<HTMLTextAreaElement | null>
  /** The open IME composition, whose text has no release time yet. */
  readonly composition: React.RefObject<object | null>
  /** Keeps the opening's text for Restore. */
  readonly noteCleared: (text: string) => void
}

export function useOpening({ ledger, setLedger, phaseOf, supported, tuning, field, composition, noteCleared }: OpeningHost) {
  const [opening, setOpening] = useState<Opening | null>(openingPlan ? FIRST_ROUND : null)

  const start = useCallback((round: number, next: PlumeTuning) => {
    if (!openingPlan) return
    const plan = openingPlan
    setLedger((current) => openingUnits(plan, round, next.releaseUnit, next.holdMs, current.nextId))
    setOpening({ ...FIRST_ROUND, round })
  }, [setLedger])

  // The visitor starts: the letters still standing leave, and the field takes
  // over once they have. Smoke already in the air stays there.
  const leave = useCallback(() => {
    if (!openingPlan || !opening || opening.leaving) return
    const plan = openingPlan
    setOpening({ ...opening, leaving: true })
    setLedger((current) => ({ ...current, units: leaveNow(plan, current.units) }))
  }, [opening, setLedger])

  const end = useCallback(() => {
    const typed = opening?.typed ?? ''
    noteCleared(typed.trim() === '' ? ledger.value : '')
    setOpening(null)
    setLedger((current) => {
      const holdMs = composition.current ? OPEN_HOLD : tuning.holdMs
      return { value: typed, ...reconcileUnits([], typed, tuning.releaseUnit, performance.now(), holdMs, current.nextId) }
    })
  }, [composition, ledger.value, noteCleared, opening, setLedger, tuning.holdMs, tuning.releaseUnit])

  const nextToWrite = opening && !opening.leaving && openingPlan?.writes
    ? ledger.units.findIndex((unit) => unit.releaseAt === OPEN_HOLD) : -1
  useEffect(() => {
    if (nextToWrite < 0) return
    const timer = window.setTimeout(() => {
      setLedger((current) => ({ ...current, units: writeUnit(current.units, nextToWrite, tuning.holdMs) }))
    }, writingPause(ledger.value, ledger.units, nextToWrite))
    return () => window.clearTimeout(timer)
  }, [ledger.units, ledger.value, nextToWrite, setLedger, tuning.holdMs])

  const allLeft = opening !== null && ledger.units.every((unit) => {
    const neverLeaves = unit.releaseAt === OPEN_HOLD
    return neverLeaves ? opening.leaving : phaseOf(unit) !== 'held'
  })
  useLayoutEffect(() => {
    if (!opening || !openingPlan || !(allLeft || opening.leaving)) return
    const hasNext = !opening.leaving && opening.round + 1 < openingPlan.texts.length
    const pause = opening.leaving ? 0 : Math.max(hasNext ? openingPlan.gapMs : 0, supported ? 0 : PLAIN_FADE_MS)
    if (allLeft && pause === 0) {
      end()
      return
    }
    const timer = window.setTimeout(() => {
      if (hasNext) start(opening.round + 1, tuning)
      else end()
    }, allLeft ? pause : LEAVE_LIMIT_MS)
    return () => window.clearTimeout(timer)
  }, [allLeft, end, opening, start, supported, tuning])

  // Focus the page takes on load (plumeFocus.ts, whose effect runs before this
  // one) and focus that returns with the window are not the visitor starting.
  const loaded = useRef(false)
  useEffect(() => {
    loaded.current = true
    return () => { loaded.current = false }
  }, [])
  const holdsFocus = useRef(false)
  const noteFocus = useCallback(() => {
    if (!holdsFocus.current && loaded.current) leave()
    holdsFocus.current = true
  }, [leave])
  const noteBlur = useCallback(() => {
    holdsFocus.current = document.activeElement === field.current
  }, [field])

  const type = useCallback((typed: string) => {
    leave()
    setOpening((current) => current && { ...current, typed })
  }, [leave])
  const drop = useCallback(() => setOpening(null), [])
  /** Plays the opening again from its start, when it still plays. */
  const replay = useCallback((next: PlumeTuning) => {
    if (opening) start(0, next)
    return opening !== null
  }, [opening, start])

  return useMemo(() => {
    const plan = opening ? openingPlan : null
    const fadesIn = opening !== null && opening.round > 0 && !plan?.writes
    const arrival = fadesIn ? 'fades-in' : 'stands'
    return {
      /** How the text on the page arrived, while the opening plays. */
      playing: opening ? arrival : undefined,
      /** What the visitor typed so far, while the opening plays. */
      typed: opening?.typed,
      placeholder: openingPlan && !opening ? 'Type here' : undefined,
      unwritten: plan ? (unit: TimedUnit) => isUnwritten(plan, unit) : undefined,
      leave, type, drop, replay, noteFocus, noteBlur,
    }
  }, [drop, leave, noteBlur, noteFocus, opening, replay, type])
}
