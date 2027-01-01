// The plan's meetings — one day in eight rooms. A narrow page shows the first four.
//
// Two pairs start at the same hour in rooms side by side. So the plan opens with
// pieces that have already flowed together, and a hand can pull them apart.
import type { Span } from './liquidCalendarLaw'

export const rooms = ['Fern', 'Moss', 'Pine', 'Reed', 'Sage', 'Poppy', 'Ivy', 'Mint'] as const
export const OPENS = 9
export const CLOSES = 18
export const hoursOfDay = Array.from({ length: CLOSES - OPENS }, (_, i) => OPENS + i)

export interface Meeting {
  readonly id: number
  readonly title: string
  readonly room: number
  readonly start: number
  readonly hours: number
}
const day: readonly (readonly [title: string, room: number, start: number, hours: number])[] = [
  ['Client visit', 0, 11, 2], ['Chess', 0, 16, 1.5],
  ['Pricing', 1, 9.5, 2], ['Site launch', 1, 14, 2.5],
  ['Stand-up', 2, 9, 1], ['Design crit', 2, 14, 2],
  ['Auditors', 3, 10.5, 2.5], ['Hiring', 3, 15.5, 2],
  ['Workshop', 4, 9.5, 2.5], ['Lunch talk', 4, 13, 1.5],
  ['Lea, Tom', 5, 13, 2], ['Legal', 6, 10.5, 2],
  ['User tests', 6, 15, 2], ['Sales', 7, 12, 1.5],
]
export const meetings: readonly Meeting[] = day.map(([title, room, start, hours], id) => ({ id, title, room, start, hours }))

// What new meetings are called, in turn.
const titles = ['Coffee', 'Interview', 'Demo', 'One to one', 'Retro', 'Call', 'Review', 'Planning']
export const titleOf = (index: number) => titles[index % titles.length] ?? 'Meeting'

/** 13.5 becomes 13:30. */
export const clock = (hour: number) => Math.floor(hour) + ':' + String(Math.round((hour % 1) * 60)).padStart(2, '0')

/** A meeting in words, with its rooms and hours from when the day opens. */
export function nameOf(title: string, { left, right, top, bottom }: Span): string {
  const where = rooms.slice(Math.round(left), Math.round(right)).join(' and ')
  return title + ', ' + where + ', ' + clock(top + OPENS) + ' to ' + clock(bottom + OPENS)
}
