// Pad readout — the line under the pad, the Tear off button, and the torn
// stubs on the binding, all read from the sheet's motion.
//
// Law: a reading renders in the same commit as the page turn it describes.
// The reading changes inside the canvas frame, where the turn's own state
// updates also run; through `useSyncExternalStore` it rendered first, at sync
// priority, and showed the new mode against the old day (2026-12-16 review).
//
// Ownership: `tearPlannerMotion` owns the reading; this module only shows it.

import { useEffect, useState } from 'react'
import { useLatest } from '../../lib/useLatest'
import { HOLE_PITCH_PX } from './tearPlannerFoldLaw'
import type { SheetMotion, SheetReading } from './tearPlannerMotion'
import type { Sheet } from './tearPlannerAlmanac'
import { countDone, type Slots } from './tearPlannerTasks'
import { FULL_SHEET } from './TearPlannerPage'

/** How much wider than the full sheet tearPlanner.css draws the strip a stub is cut from, so it spans the wide sheet. */
const STUB_EXTRA_W = 104

/**
 * A value of the sheet's reading, kept as React state. A reading changes in
 * the canvas frame, where the page turn's own state updates also run; as plain
 * state they render together. Through `useSyncExternalStore` the reading
 * would render first, at sync priority, against the old day.
 */
export function useSheetReading<T>(motion: SheetMotion, select: (reading: SheetReading) => T): T {
  const [value, setValue] = useState(() => select(motion.reading()))
  const selectLatest = useLatest(select)
  useEffect(() => {
    const update = () => setValue(selectLatest.current(motion.reading()))
    update()
    return motion.subscribeReading(update)
  }, [motion, selectLatest])
  return value
}

const wholeReading = (reading: SheetReading) => reading
export const isFalling = (reading: SheetReading) => reading.mode === 'fall'
const holesTornOf = (reading: SheetReading) => reading.holesTorn

export function PadBinding({ motion, offset, width }: { readonly motion: SheetMotion; readonly offset: number; readonly width: number }) {
  const holesTorn = useSheetReading(motion, holesTornOf)
  return (
    <div className="tp-binding" aria-hidden="true">
      {offset > 0 && <TornStub width={width} />}
      {holesTorn > 0 && <TornStub width={Math.min(width, holesTorn * HOLE_PITCH_PX)} />}
    </div>
  )
}

export function PadReadout({
  motion,
  today,
  tomorrow,
  todaySlots,
  tomorrowSlots,
  carrying,
  onTear,
}: {
  readonly motion: SheetMotion
  readonly today: Sheet
  readonly tomorrow: Sheet
  readonly todaySlots: Slots
  readonly tomorrowSlots: Slots
  readonly carrying: number
  readonly onTear: () => void
}) {
  const reading = useSheetReading(motion, wholeReading)
  const torn = reading.mode === 'fall'
  const turningPage = torn || reading.mode === 'auto'
  const done = countDone(torn ? tomorrowSlots : todaySlots)
  return (
    <footer className="tp-readout">
      <p className="tp-statement">
        {(torn ? tomorrow : today).weekday} · {done.done} of {done.total} done
      </p>
      <p className="tp-readout-line">{readingLine(reading, carrying, tomorrow.weekday, today.daysLeft)}</p>
      {/* Stays focusable while the page turns, so a keyboard press keeps its place. */}
      <button type="button" className="tp-tear" onClick={onTear} aria-disabled={turningPage || undefined}>
        Tear off {(torn ? tomorrow : today).weekday}
      </button>
    </footer>
  )
}

/** The torn lower edge of a stub `width` px wide, plus `extra` px to its left. */
export function stubEdge(width: number, extra = 0): string {
  const points = ['0 0', '100% 0']
  for (let x = width; x >= -extra; x -= 1.1) {
    const fibre = fract(Math.sin(Math.floor(x * 0.9) * 12.9898) * 43758.5453)
    points.push(`${(x + extra).toFixed(1)}px ${(3.2 + fibre * 3.6).toFixed(2)}px`)
  }
  return `polygon(${points.join(', ')})`
}
const STUB_EDGE = stubEdge(FULL_SHEET.width, STUB_EXTRA_W)

function fract(value: number): number {
  return value - Math.floor(value)
}

function TornStub({ width }: { readonly width: number }) {
  return (
    <span className="tp-stub" style={{ width }}>
      <span style={{ clipPath: STUB_EDGE }} />
    </span>
  )
}

function readingLine(reading: SheetReading, carrying: number, nextWeekday: string, daysLeft: number): string {
  const torn = `perforation ${reading.holesTorn}/${reading.holesTotal} torn`
  if (reading.mode === 'fall') return 'torn off'
  if (reading.mode === 'drag' || reading.mode === 'auto') return `lift ${Math.round(reading.liftMm)} mm · ${torn}`
  const pad = `${carrying} carry to ${nextWeekday.slice(0, 3)} · ${daysLeft + 1} sheets on the pad`
  return reading.holesTorn > 0 ? `${pad} · ${torn}` : pad
}
