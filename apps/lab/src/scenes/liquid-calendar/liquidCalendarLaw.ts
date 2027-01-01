// Making way — where every meeting lies while others are held, in rooms and hours.
//
// The law: no two meetings overlap, and a meeting gives way only while something
// needs its place. Every meeting keeps the place it was last put, its wish. Each
// layout starts from the wishes, so a pushed meeting comes back by itself.
//
// The meeting touched last has its way. One it reaches from the side gives up
// width until it has lost half a room. From there the two share the room: the
// other gives up time, slides on, and passes its own neighbor the rest.
//
// Ownership: glassBlock.ts moves the glass to these places, and liquidCalendarScene.ts
// converts to px.
export interface Span {
  /** In rooms, from the first room's left side. */
  readonly left: number
  readonly right: number
  /** In hours, from when the day opens. */
  readonly top: number
  readonly bottom: number
}
export interface Placed {
  readonly id: number
  readonly span: Span
}
export interface PlanSize {
  readonly rooms: number
  readonly hours: number
  /** The width of a room over the height of an hour, in px. */
  readonly aspect: number
}
export type Side = 'above' | 'below'

/** What a held meeting remembers about the ones it pushes. */
export interface Hold {
  readonly sides: Map<number, Side>
  /** A meeting that moves can pass another one. One that stretches only pushes it. */
  passes: boolean
}

/** The shortest meeting, in hours. */
export const SHORTEST = 0.5
/** Meetings start and end on a quarter of an hour. */
export const QUARTER = 0.25
// The rest of a push squeezes. By eye: both ends of a pushed piece should move.
const SLIDES = 0.4
// A finger resting where two centers meet must not send a piece back and forth.
const PASSES_BY = 0.15

interface Lane {
  readonly id: number
  readonly rooms: readonly number[]
  top: number
  bottom: number
}

const quarters = (hours: number) => Math.round(hours / QUARTER) * QUARTER
const middle = ({ top, bottom }: { readonly top: number; readonly bottom: number }) => (top + bottom) / 2
const shares = (a: Lane, b: Lane) => a.rooms.some((room) => b.rooms.includes(room))

function laneOf({ id, span }: Placed, { rooms }: PlanSize): Lane {
  const taken = Array.from({ length: rooms }, (_, room) => room).filter((room) => Math.min(span.right, room + 1) - Math.max(span.left, room) >= 0.5)
  return { id, rooms: taken, top: span.top, bottom: span.bottom }
}

/** Pushes the lanes down until none overlaps `fixed` or another. `settles` keeps them on quarter hours. */
function pushDown(fixed: Lane, lanes: readonly Lane[], hours: number, settles: boolean) {
  const order = [...lanes].sort((a, b) => a.top - b.top)
  const limits = new Map<Lane, number>()
  for (const lane of [...order].reverse()) {
    const under = order.filter((other) => limits.has(other) && shares(other, lane)).map((other) => (limits.get(other) ?? hours) - SHORTEST)
    limits.set(lane, Math.min(hours, ...under))
  }
  const placed = [fixed]
  for (const lane of order) {
    const floor = Math.max(...placed.filter((other) => shares(other, lane)).map(({ bottom }) => bottom), 0)
    const push = floor - lane.top
    if (push > 0) {
      const bottom = Math.max(lane.bottom + SLIDES * push, floor + SHORTEST)
      lane.top = floor
      lane.bottom = Math.min(limits.get(lane) ?? hours, settles ? quarters(bottom) : bottom)
    }
    placed.push(lane)
  }
}

const flip = (lane: Lane, hours: number): Lane => ({ ...lane, top: hours - lane.bottom, bottom: hours - lane.top })

/** Lets one meeting have its place and moves the others out of it. */
function makeWay(size: PlanSize, placed: readonly Placed[], id: number, settles: boolean, hold?: Hold): Placed[] {
  const lanes = placed.map((item) => laneOf(item, size))
  const fixed = lanes.find((lane) => lane.id === id)
  const held = placed.find((item) => item.id === id)?.span
  if (!fixed || !held) return [...placed]
  const sides = new Map<Lane, Side>()
  for (const lane of lanes) {
    if (lane === fixed) continue
    const past = middle(lane) - middle(fixed)
    const now: Side = past < 0 ? 'above' : 'below'
    const before = shares(lane, fixed) ? hold?.sides.get(lane.id) : undefined
    const keeps = before !== undefined && (!hold?.passes || Math.abs(past) < PASSES_BY)
    sides.set(lane, keeps ? before : now)
  }
  // A side without room for its meetings at their shortest sends the nearest one to the other side.
  for (const room of fixed.rooms) {
    const on = (side: Side) => lanes.filter((lane) => sides.get(lane) === side && lane.rooms.includes(room)).sort((a, b) => Math.abs(middle(a) - middle(fixed)) - Math.abs(middle(b) - middle(fixed)))
    const above = on('above')
    const spareAbove = Math.ceil(above.length - fixed.top / SHORTEST - 1e-6)
    above.slice(0, Math.max(0, spareAbove)).forEach((lane) => sides.set(lane, 'below'))
    const below = on('below')
    const spareBelow = Math.ceil(below.length - (size.hours - fixed.bottom) / SHORTEST - 1e-6)
    if (spareAbove <= 0) below.slice(0, Math.max(0, spareBelow)).forEach((lane) => sides.set(lane, 'above'))
  }
  if (hold) {
    hold.sides.clear()
    for (const [lane, side] of sides) if (shares(lane, fixed)) hold.sides.set(lane.id, side)
  }
  const isOn = (side: Side) => (lane: Lane) => sides.get(lane) === side
  const below = lanes.filter(isOn('below'))
  pushDown(fixed, below, size.hours, settles)
  const above = lanes.filter(isOn('above')).map((lane) => flip(lane, size.hours))
  pushDown(flip(fixed, size.hours), above, size.hours, settles)
  const moved = new Map([...below, ...above.map((lane) => flip(lane, size.hours))].map((lane) => [lane.id, lane]))
  return placed.map((item) => {
    const lane = moved.get(item.id)
    if (!lane) return item
    const { top, bottom } = lane
    const { left, right } = item.span
    if (shares(lane, fixed)) return { id: item.id, span: { left, right, top, bottom } }
    // From the side it gives up as much width as the corner that reaches it is deep.
    const deep = (Math.min(bottom, held.bottom) - Math.max(top, held.top)) / size.aspect
    const wide = Math.min(right, held.right) - Math.max(left, held.left)
    const squeeze = Math.max(0, Math.min(wide, deep * 1.5))
    const isRight = left + right > held.left + held.right
    return { id: item.id, span: { left: left + (isRight ? squeeze : 0), right: right - (isRight ? 0 : squeeze), top, bottom } }
  })
}

/**
 * Where every meeting lies. `order` names the ones that were touched, the last
 * one last, and `holds` the ones a finger holds now.
 */
export function arrange(size: PlanSize, wishes: readonly Placed[], order: readonly number[], holds: ReadonlyMap<number, Hold>): Placed[] {
  let placed = [...wishes]
  for (const id of order) {
    const wish = wishes.find((item) => item.id === id)
    if (!wish) continue
    placed = makeWay(size, placed.map((item) => (item.id === id ? wish : item)), id, !holds.has(id), holds.get(id))
  }
  return placed
}

/** How far a held meeting can stretch before the ones it pushes are at their shortest, in hours. */
export function roomAround(size: PlanSize, placed: readonly Placed[], id: number, { sides }: Hold): Pick<Span, 'top' | 'bottom'> {
  const lanes = placed.map((item) => laneOf(item, size))
  const fixed = lanes.find((lane) => lane.id === id)
  const most = (side: Side) => Math.max(0, ...(fixed?.rooms ?? []).map((room) => lanes.filter((lane) => sides.get(lane.id) === side && lane.rooms.includes(room)).length))
  return { top: most('above') * SHORTEST, bottom: size.hours - most('below') * SHORTEST }
}

/** Whether any two meetings lie on each other. */
export function overlaps(placed: readonly Placed[]): boolean {
  return placed.some((a, i) => placed.slice(i + 1).some((b) => {
    const across = Math.min(a.span.right, b.span.right) - Math.max(a.span.left, b.span.left)
    const down = Math.min(a.span.bottom, b.span.bottom) - Math.max(a.span.top, b.span.top)
    return across > 1e-6 && down > 1e-6
  }))
}

/** Whether a day can stay like this: every meeting inside it, apart from the others and no shorter than the shortest. */
export function fits({ hours }: PlanSize, placed: readonly Placed[]): boolean {
  const isWhole = ({ span: { top, bottom } }: Placed) => top > -1e-6 && bottom < hours + 1e-6 && bottom - top > SHORTEST - 1e-6
  return !overlaps(placed) && placed.every(isWhole)
}

/** The whole rooms and quarter hours nearest to a span. A meeting that only moved keeps its length. */
export function snap(size: PlanSize, { left, right, top, bottom }: Span, moved: boolean): Span {
  const within = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
  if (moved) {
    const width = Math.max(1, Math.round(right - left))
    const length = Math.max(SHORTEST, quarters(bottom - top))
    const room = within(Math.round(left), 0, size.rooms - width)
    const start = within(quarters(top), 0, size.hours - length)
    return { left: room, right: room + width, top: start, bottom: start + length }
  }
  const first = within(Math.round(left), 0, size.rooms - 1)
  const start = within(quarters(top), 0, size.hours - SHORTEST)
  return {
    left: first,
    right: within(Math.round(right), first + 1, size.rooms),
    top: start,
    bottom: within(quarters(bottom), start + SHORTEST, size.hours),
  }
}
