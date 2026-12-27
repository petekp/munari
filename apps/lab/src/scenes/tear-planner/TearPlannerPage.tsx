// Planner sheet — one day's page of the pad as ordinary HTML: the printed
// date and almanac, and a ruled list of real checkboxes and text fields.
// Both live pages render this component with the same layout, so a task
// carried to tomorrow sits on the same ruled line as it did today.
import { PAD_CITY, type Sheet } from './tearPlannerAlmanac'
import type { Slots } from './tearPlannerTasks'
import { GRAB_RADIUS } from './tearPlannerMotion'

export interface SheetSize {
  readonly width: number
  readonly height: number
}

/** A sheet on a window wide enough for its 452 px board. */
export const FULL_SHEET: SheetSize = { width: 420, height: 594 }
/**
 * A sheet on a phone. 312 px fits a 360 px screen with its 336 px board, and
 * 424 px keeps the grab corner inside a phone browser's page area (Pete's
 * pick of 2026-12-16, from mocks measured at 390 × 844 and 360 × 640).
 */
export const COMPACT_SHEET: SheetSize = { width: 312, height: 424 }
/** A sheet on a phone too short for the compact one: the date and the ruled lines, without the almanac. */
export const SHORT_SHEET: SheetSize = { width: 312, height: 300 }

/** The full sheet's 452 px board with 16 px of wall either side; a narrower stage gets a phone's sheet. */
const FULL_PAD_MIN_WIDTH = FULL_SHEET.width + 32 + 2 * 16
/** Down to this height the compact sheet's grab corner, 556 px from the top, is on the stage. */
const COMPACT_PAD_MIN_HEIGHT = 560

/** Under this a 212 px sheet's pad, 280 px with its board and stack edge, leaves the stage. tearPlanner.css lowers the board at the same height. */
const LOW_STAGE_BELOW = 280

const clamp = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value))

/**
 * The sheet for a phone held sideways, the date left of the ruled lines. Its
 * width leaves 210 px for the readout beside the pad down to 436 px, where a
 * line still holds 30 characters. Its height leaves 78 px for the board, the
 * binding, the stack edge and the wall, down to seven lines of 28 px. Safari
 * leaves an iPhone 16e a 239 px stage (iOS 26.2 Simulator, 2026-12-27); there
 * the board is 16 px lower, the wall goes, and seven lines of 24 px keep the
 * grab corner on the page.
 */
export function wideSheet(stageWidth: number, stageHeight: number): SheetSize {
  const height = stageHeight < LOW_STAGE_BELOW ? clamp(184, stageHeight - 53, 212) : clamp(212, stageHeight - 78, 236)
  return { width: clamp(436, stageWidth - 298, 524), height }
}

/** The sheet that fits a stage of this size. */
export function sheetSizeFor(stageWidth: number, stageHeight: number, coarsePointer: boolean): SheetSize {
  if (coarsePointer && stageWidth >= 560 && stageHeight <= 480) return wideSheet(stageWidth, stageHeight)
  if (stageWidth >= FULL_PAD_MIN_WIDTH) return FULL_SHEET
  return stageHeight >= COMPACT_PAD_MIN_HEIGHT ? COMPACT_SHEET : SHORT_SHEET
}

/** The layout tearPlanner.css draws a sheet in. */
export function sheetLayout(size: SheetSize): 'full' | 'compact' | 'short' | 'wide' {
  if (size === FULL_SHEET) return 'full'
  if (size === COMPACT_SHEET) return 'compact'
  return size === SHORT_SHEET ? 'short' : 'wide'
}

export function TearPlannerPage({
  size,
  sheet,
  slots,
  carriedCount,
  onText,
  onToggle,
}: {
  readonly size: SheetSize
  readonly sheet: Sheet
  readonly slots: Slots
  readonly carriedCount: number
  readonly onText: (slot: number, text: string) => void
  readonly onToggle: (slot: number) => void
}) {
  return (
    <article className="tp-sheet" data-sunday={sheet.isSunday || undefined} style={{ width: size.width, height: size.height }}>
      <header className="tp-sheet-head">
        <span>{sheet.month} {sheet.year}</span>
        <span>Week {sheet.week}</span>
      </header>
      <div className="tp-date">
        <span className="tp-numeral">{sheet.day}</span>
        <span className="tp-weekday">{sheet.weekday}</span>
      </div>
      <dl className="tp-almanac">
        <div><dt>Sunrise</dt><dd>{sheet.sunrise}</dd></div>
        <div><dt>Sunset</dt><dd>{sheet.sunset}</dd></div>
        <div><dt>Daylight</dt><dd>{sheet.daylight}</dd></div>
        <div><dt>Moon</dt><dd>{sheet.moon}</dd></div>
      </dl>
      <p className="tp-yearline">Day {sheet.dayOfYear} of {sheet.year} · {sheet.daysLeft} to go</p>
      <section className="tp-list" aria-label={`To do on ${sheet.weekday} ${sheet.day} ${sheet.month}`}>
        <h2 className="tp-list-title">
          <span>To do</span>
          {carriedCount > 0 && <span className="tp-list-carried">{carriedCount} carried over</span>}
        </h2>
        <ol className="tp-rows">
          {slots.map((task, slot) => {
            const hasText = task !== null && task.text.trim() !== ''
            const label = `${sheet.weekday}, line ${slot + 1}`
            return (
              <li key={slot} className="tp-row" data-done={task?.done || undefined}>
                <input
                  type="checkbox"
                  className="tp-check"
                  aria-label={hasText ? `Done: ${task.text}` : `${label}: nothing to tick`}
                  checked={task?.done ?? false}
                  disabled={!hasText}
                  onChange={() => onToggle(slot)}
                />
                <input
                  type="text"
                  className="tp-task"
                  aria-label={label}
                  value={task?.text ?? ''}
                  spellCheck={false}
                  onChange={(event) => onText(slot, event.target.value)}
                />
                {task?.carriedFrom && <span className="tp-from">from {task.carriedFrom.slice(0, 3)}</span>}
              </li>
            )
          })}
        </ol>
      </section>
      <footer className="tp-sheet-foot">
        <span>{sheet.weekday.slice(0, 3)} {sheet.day}</span>
        <span>{PAD_CITY.name} · {PAD_CITY.latitudeLabel}</span>
      </footer>
      <GrabZone />
    </article>
  )
}

/** The sheet's grab zone, drawn for its cursor and its touch-action; `touch` places it over the sheets. */
export function GrabZone({ touch = false }: { readonly touch?: boolean }) {
  return (
    <div className={touch ? 'tp-grip tp-grip-touch' : 'tp-grip'} style={{ width: GRAB_RADIUS, height: GRAB_RADIUS }} aria-hidden="true" />
  )
}
