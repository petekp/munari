// The view — how the day is laid over the page, and how hours and rooms turn into px.
//
// The law: a meeting has a place in rooms and hours, and px follow from the view.
// So a window that changes its size changes the view and never the plan.
import type { GlassBox } from '../../behaviors/glassBlock'
import type { PlanSize, Span } from './liquidCalendarLaw'
import { CLOSES, OPENS, rooms } from './liquidCalendarMeetings'

export interface PlanView {
  readonly w: number
  readonly h: number
  /** Large type and wide margins. */
  readonly isWide: boolean
  /** The rooms it shows, from the first one. */
  readonly count: number
  readonly left: number
  readonly top: number
  readonly column: number
  readonly hour: number
}

/** Half the gap between two meetings, in px. */
export const INSET = 3
// An hour lower than this leaves no line of text in half an hour. Such a plan is taller than its window and scrolls.
const LOWEST_HOUR = 56

export function planOf(w: number, windowHeight: number): PlanView {
  const isWide = w >= 1000
  const count = w >= 720 ? rooms.length : rooms.length / 2
  const left = isWide ? 84 : 36
  const top = isWide ? 72 : 48
  const right = isWide ? 28 : 8
  const bottom = isWide ? 24 : 12
  const h = Math.max(windowHeight, top + bottom + LOWEST_HOUR * (CLOSES - OPENS))
  return { w, h, isWide, count, left, top, column: (w - left - right) / count, hour: (h - top - bottom) / (CLOSES - OPENS) }
}

export const sizeOf = ({ count, column, hour }: PlanView): PlanSize => ({ rooms: count, hours: CLOSES - OPENS, aspect: column / hour })

export function boxOf(view: PlanView, { left, right, top, bottom }: Span): GlassBox {
  return {
    left: view.left + left * view.column + INSET,
    right: view.left + right * view.column - INSET,
    top: view.top + top * view.hour + INSET,
    bottom: view.top + bottom * view.hour - INSET,
  }
}
export function spanOf(view: PlanView, { left, right, top, bottom }: GlassBox): Span {
  return {
    left: (left - INSET - view.left) / view.column,
    right: (right + INSET - view.left) / view.column,
    top: (top - INSET - view.top) / view.hour,
    bottom: (bottom + INSET - view.top) / view.hour,
  }
}
