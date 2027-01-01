// Places — where a new meeting goes, and where a cut parts one.
//
// The law: both land on quarter hours and leave no meeting shorter than the
// shortest, wherever the finger was. So each of them answers every press.
import { overlaps, QUARTER, SHORTEST, type Placed, type PlanSize, type Span } from './liquidCalendarLaw'

/** A new meeting's length where there is room for it, in hours. */
const LENGTH = 1

const quarters = (hours: number) => Math.round(hours / QUARTER) * QUARTER
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))

/**
 * The place for a meeting made at a point, in rooms and hours. It fits between the
 * meetings above and below. A gap too short for any meeting gives the shortest one,
 * which pushes.
 */
export function placeAt({ rooms, hours }: PlanSize, placed: readonly Placed[], x: number, y: number): Span {
  const room = clamp(Math.floor(x), 0, rooms - 1)
  const inRoom = placed.filter(({ span }) => span.left < room + 1 - 1e-6 && span.right > room + 1e-6)
  const isAbove = ({ span: { top, bottom } }: Placed) => top + bottom < 2 * y
  const above = Math.max(0, ...inRoom.filter(isAbove).map(({ span }) => span.bottom))
  const below = Math.min(hours, ...inRoom.filter((item) => !isAbove(item)).map(({ span }) => span.top))
  const fits = below - above >= SHORTEST - 1e-6
  const length = fits ? Math.min(LENGTH, below - above) : SHORTEST
  const [low, high] = fits ? [above, below - length] : [0, hours - length]
  const top = clamp(quarters(y - length / 2), low, high)
  return { left: room, right: room + 1, top, bottom: top + length }
}

/** The first free place of the day, room by room, or null when the day is full. */
export function firstFree({ rooms, hours }: PlanSize, placed: readonly Placed[]): Span | null {
  for (const length of [LENGTH, SHORTEST]) {
    for (let room = 0; room < rooms; room++) {
      for (let top = 0; top + length <= hours; top += QUARTER) {
        const span = { left: room, right: room + 1, top, bottom: top + length }
        if (!placed.some((item) => overlaps([item, { id: -1, span }]))) return span
      }
    }
  }
  return null
}

/** Where a cut at an hour parts a meeting, or null when it is too short for two. */
export function cutAt({ top, bottom }: Span, hour: number): number | null {
  if (bottom - top < 2 * SHORTEST - 1e-6) return null
  return clamp(quarters(hour), top + SHORTEST, bottom - SHORTEST)
}
