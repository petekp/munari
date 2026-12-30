// Planner looks — three redesigns of the pad for Pete to choose from, shown by
// `?look=a`, `?look=b` and `?look=c`. Temporary: the one he picks replaces
// the current pad, and this file goes.
//
// Every look has the same task rows and the same hold: a press anywhere on the
// paper that is not on a checkbox or a task lifts the corner at once, where the
// thumb does not cover it.

import { useMemo, type CSSProperties } from 'react'
import { safeSides } from '../../lib/safeSides'
import { HOLE_PITCH_PX } from './tearPlannerFoldLaw'
import type { HandFeel, SheetMotion, SheetReading } from './tearPlannerMotion'
import type { Sheet } from './tearPlannerAlmanac'
import type { SheetSize } from './TearPlannerPage'
import type { Days, Slots } from './tearPlannerTasks'
import { stubEdge, useSheetReading } from './TearPlannerReadout'
import './tearPlannerLooks.css'

/** Where a look puts its sheet: the sheet's size, and its left and top on the stage. */
export interface PlacedSheet extends SheetSize {
  readonly left: number
  readonly top: number
  readonly wide: boolean
  /** The canvas's field of view, in degrees, that puts the camera `cameraDistance` away. */
  readonly fov: number
}

export interface PlannerLook {
  readonly id: 'a' | 'b' | 'c'
  readonly place: (stageWidth: number, stageHeight: number) => Placement
  /** The feel on a sheet at least `FULL_LIFT_HEIGHT` tall. */
  readonly feel: HandFeel
  /** The sheet's width or height, by shape, at which its type is drawn at the CSS size. */
  readonly drawnAt: { readonly tall: number; readonly wide: number }
}

/** On a lower sheet the corner lifts less, in proportion, so that a press alone tears nothing. */
const FULL_LIFT_HEIGHT = 474

/** A wide sheet's corner is far from most of its holes. At a full share, a press alone tore two of look B's at 844 × 286. */
const WIDE_LIFT_SHARE = 0.75

export function feelOn(look: PlannerLook, size: SheetSize): HandFeel {
  const share = Math.min(1, size.height / FULL_LIFT_HEIGHT) * (isWide(size) ? WIDE_LIFT_SHARE : 1)
  const lift = (v: HandFeel['rest']) => ({ x: v.x * share, y: v.y * share })
  return { rest: lift(look.feel.rest), hold: lift(look.feel.hold), carries: look.feel.carries }
}

/** The binding's height in tearPlannerLooks.css. */
const BINDING = 10
/** Look B's strip above the page, with the month and the button. */
const STRIP = 44

export function placeSheet(look: PlannerLook, stageWidth: number, stageHeight: number): PlacedSheet {
  return { ...look.place(stageWidth, stageHeight), fov: fovFor(stageWidth, stageHeight) }
}

export const isPlaced = (size: SheetSize): size is PlacedSheet => 'left' in size

type LookStyle = CSSProperties & Record<`--${string}`, string>

/**
 * How far away the camera stands, in px. A lifted corner is drawn further from
 * the middle of the stage, and on a phone held sideways a 30° lens, 550 px
 * away, drew look B's resting corner past the edge of the screen.
 */
const cameraDistance = (stageWidth: number) => Math.max(1100, stageWidth * 1.7)
const fovFor = (stageWidth: number, stageHeight: number) => (2 * Math.atan(stageHeight / 2 / cameraDistance(stageWidth)) * 180) / Math.PI

type Placement = Omit<PlacedSheet, 'fov'>

const place = (left: number, top: number, width: number, height: number, wide: boolean): Placement => ({
  left: Math.round(left),
  top: Math.round(top),
  width: Math.round(width),
  height: Math.round(height),
  wide,
})
const isSideways = (width: number, height: number) => width > height * 1.6 && height < 480

const LOOKS = {
  a: {
    id: 'a',
    place: (w: number, h: number) => {
      if (isSideways(w, h)) {
        const width = Math.min(560, w * 0.66)
        return place((w - width) / 2, 22, width, h - 48, true)
      }
      const width = Math.min(w - 56, 460, (h - 112) / 1.42)
      const height = width * 1.42
      return place((w - width) / 2, (h - height - 70) / 2 + BINDING, width, height, false)
    },
    feel: { rest: { x: -20, y: -18 }, hold: { x: -46, y: -42 }, carries: false },
    drawnAt: { tall: 334, wide: 248 },
  },
  b: {
    id: 'b',
    place: (w: number, h: number) => place(0, STRIP + BINDING, w, h - STRIP - BINDING, w > h * 1.2),
    feel: { rest: { x: -26, y: -24 }, hold: { x: -60, y: -54 }, carries: true },
    drawnAt: { tall: 390, wide: 240 },
  },
  c: {
    id: 'c',
    place: (w: number, h: number) => {
      const { left, right } = safeSides()
      if (isSideways(w, h)) {
        const width = Math.min(500, (w - left - right) * 0.58)
        return place(w - right - 28 - width, 12 + BINDING, width, h - 52, true)
      }
      if (w >= 940) return place(w / 2 - 60, (h - 504) / 2, 480, 504, false)
      const width = Math.min(w - 48, 480, h - 220)
      const height = width * 1.05
      return place((w - width) / 2, h - height - 40, width, height, false)
    },
    feel: { rest: { x: 0, y: 0 }, hold: { x: -60, y: -54 }, carries: true },
    drawnAt: { tall: 342, wide: 244 },
  },
} satisfies Record<PlannerLook['id'], PlannerLook>

/** The look the address asks for, or null for the pad as it is. */
export const LOOK: PlannerLook | null = (() => {
  const asked = new URLSearchParams(window.location.search).get('look')
  return asked === 'a' || asked === 'b' || asked === 'c' ? LOOKS[asked] : null
})()

/** Fewer tasks than the full pad, so the date and the paper lead. */
export const LOOK_SEED: Days = {
  0: [
    { id: 't1', text: 'Return library books', done: true },
    { id: 't2', text: 'Pay council tax', done: false },
    { id: 't3', text: 'Repot the fig', done: false },
    null, null, null, null,
  ],
  1: [{ id: 't4', text: 'Dentist, 09:40', done: false }, null, null, null, null, null, null],
}

/** Each weekday's paper and ink in look B. */
const DAY_COLOURS = new Map([
  ['Monday', { paper: '#2447d6', ink: '#ffffff' }],
  ['Tuesday', { paper: '#ffb000', ink: '#1a1200' }],
  ['Wednesday', { paper: '#00754a', ink: '#ffffff' }],
  ['Thursday', { paper: '#ff9ec2', ink: '#2b0014' }],
  ['Friday', { paper: '#5b2ea6', ink: '#ffffff' }],
  ['Saturday', { paper: '#8fd0f0', ink: '#00202e' }],
  ['Sunday', { paper: '#d8232a', ink: '#ffffff' }],
])

/** The next page's paper, for the slot behind it: that page is drawn a fraction of a pixel smaller than its slot. */
export function paperBeneath(look: PlannerLook, weekday: string): string {
  if (look.id === 'b') return DAY_COLOURS.get(weekday)?.paper ?? '#ffffff'
  return look.id === 'c' ? '#ffd43b' : '#ffffff'
}

const ROWS_SHOWN = 4

function pageStyle(look: PlannerLook, size: SheetSize, weekday: string): LookStyle {
  const wide = isWide(size)
  const scale = wide ? size.height / look.drawnAt.wide : Math.min(size.width / look.drawnAt.tall, tallScale(look, size))
  const colours = DAY_COLOURS.get(weekday)
  return {
    width: size.width,
    height: size.height,
    '--scale': scale.toFixed(3),
    // At least 16 px: iPhone Safari zooms the page into a smaller text field.
    '--text-scale': textScale(scale).toFixed(3),
    '--day-paper': colours?.paper ?? '#ffffff',
    '--day-ink': colours?.ink ?? '#000000',
  }
}

const isWide = (size: SheetSize) => size.width > size.height * 1.2
const textScale = (scale: number) => Math.max(16 / 18, Math.min(scale, 1.7))
/** Look B's weekday and four rows, in px at a text scale of 1, and its padding, date and gap, in px at a scale of 1. */
const LOOK_B_TEXT = 198
const LOOK_B_DATE = 336

/** The largest scale whose content fits the height of a tall sheet. */
function tallScale(look: PlannerLook, size: SheetSize): number {
  if (look.id !== 'b') return size.height / (look.drawnAt.tall * (look.id === 'a' ? 1.42 : 1.05))
  // B's page takes the phone's own shape, and its text never drops below 16 px, so the date gives way.
  return (size.height - LOOK_B_TEXT * textScale(size.width / look.drawnAt.tall)) / LOOK_B_DATE
}

function surroundStyle(placed: PlacedSheet): LookStyle {
  return {
    '--sheet-left': `${placed.left}px`,
    '--sheet-right': `${placed.left + placed.width}px`,
    '--sheet-bottom': `${placed.top + placed.height}px`,
  }
}

export function LookPage({
  look,
  size,
  sheet,
  slots,
  live,
  onText,
  onToggle,
}: {
  readonly look: PlannerLook
  readonly size: SheetSize
  /** The page a visitor works on. Look C prints its black corner there only, so a lifted one shows against yellow. */
  readonly live: boolean
  readonly sheet: Sheet
  readonly slots: Slots
  readonly onText: (slot: number, text: string) => void
  readonly onToggle: (slot: number) => void
}) {
  const firstBlank = slots.indexOf(null)
  return (
    <article className="tpl-sheet" data-look={look.id} data-wide={isWide(size) || undefined} data-sunday={sheet.isSunday || undefined} style={pageStyle(look, size, sheet.weekday)}>
      <h1 className="tpl-date">
        {look.id === 'c'
          ? <><span>{sheet.weekday}</span> <span>{sheet.day} {sheet.month}</span></>
          : <span className="tpl-numeral">{sheet.day}</span>}
      </h1>
      <section className="tpl-list" aria-label={`To do on ${sheet.weekday} ${sheet.day} ${sheet.month}`}>
        {look.id !== 'c' && <p className="tpl-weekday">{sheet.weekday}</p>}
        <ol className="tpl-rows">
          {slots.slice(0, ROWS_SHOWN).map((task, slot) => {
            const hidden = task === null && slot !== firstBlank
            return (
              <li key={slot} className="tpl-row" data-done={task?.done || undefined} hidden={hidden}>
                {task && (
                  <input
                    type="checkbox"
                    className="tpl-check"
                    aria-label={`Done: ${task.text}`}
                    checked={task.done}
                    onChange={() => onToggle(slot)}
                  />
                )}
                <input
                  type="text"
                  className="tpl-task"
                  aria-label={`${sheet.weekday}, line ${slot + 1}`}
                  placeholder="Add a task"
                  size={Math.max(10, task?.text.length ?? 0)}
                  value={task?.text ?? ''}
                  spellCheck={false}
                  onChange={(event) => onText(slot, event.target.value)}
                />
              </li>
            )
          })}
        </ol>
      </section>
      {look.id === 'c' && live && <span className="tpl-tab" aria-hidden="true"><span>Pull</span></span>}
    </article>
  )
}

/** Is this point, in the flat sheet's px, on a checkbox or a task of the top sheet? Those keep their own presses. */
export function onControl(slot: HTMLElement | null, x: number, y: number): boolean {
  if (!slot) return false
  const sheet = slot.querySelector('.tp-layer:not([inert]) .tpl-sheet')
  if (!sheet) return false
  // From the sheet, not the slot: snapDOM keeps the sheet's own HTML far off the screen.
  const origin = sheet.getBoundingClientRect()
  const reach = 6
  return [...sheet.querySelectorAll('.tpl-check, .tpl-task')].some((control) => {
    const r = control.getBoundingClientRect()
    return x >= r.left - origin.left - reach && x <= r.right - origin.left + reach && y >= r.top - origin.top - reach && y <= r.bottom - origin.top + reach
  })
}

const holesTornOf = (reading: SheetReading) => reading.holesTorn

/** The strip a sheet hangs from: the last sheet's stub, the current tear, and in look C a red bar that grows with it. */
export function LookBinding({ look, motion, offset, width }: { readonly look: PlannerLook; readonly motion: SheetMotion; readonly offset: number; readonly width: number }) {
  const holesTorn = useSheetReading(motion, holesTornOf)
  const clipPath = useMemo(() => stubEdge(width), [width])
  const torn = Math.min(width, holesTorn * HOLE_PITCH_PX)
  const stub = (shown: number) => (
    <span className="tpl-stub" style={{ width: shown }}><span style={{ width, clipPath }} /></span>
  )
  return (
    <div className="tpl-binding" aria-hidden="true">
      {offset > 0 && stub(width)}
      {torn > 0 && stub(torn)}
      {look.id === 'c' && <span className="tpl-torn-bar" style={{ transform: `scaleX(${torn / width})` }} />}
    </div>
  )
}

const modeOf = (reading: SheetReading) => reading.mode
function hintFor(mode: SheetReading['mode']): string {
  if (mode === 'drag') return 'Keep pulling'
  if (mode === 'fall') return 'Torn off'
  return 'Pull the page to tear it off'
}

/** What a look shows beside its pad: the button that tears the page, the month in B, and the hint in C. */
export function LookSurround({
  look,
  motion,
  placed,
  today,
  tomorrow,
  onTear,
}: {
  readonly look: PlannerLook
  readonly motion: SheetMotion
  readonly placed: PlacedSheet
  readonly today: Sheet
  readonly tomorrow: Sheet
  readonly onTear: () => void
}) {
  const mode = useSheetReading(motion, modeOf)
  const turning = mode === 'fall' || mode === 'auto'
  const named = mode === 'fall' ? tomorrow : today
  return (
    <div className="tpl-surround" data-look={look.id} data-wide={placed.wide || undefined} style={surroundStyle(placed)}>
      {look.id === 'b' && <p className="tpl-month">{named.month} {named.year}</p>}
      {look.id === 'c' && <p className="tpl-hint" role="status">{hintFor(mode)}</p>}
      <button type="button" className="tpl-tear" onClick={onTear} aria-disabled={turning || undefined}>
        Tear off {named.weekday}
      </button>
    </div>
  )
}
