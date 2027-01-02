// The plan — every meeting as a piece of glass, and what its neighbors do.
//
// The law: everything moves once a frame, before anything is drawn. A held
// meeting follows its fingers, liquidCalendarLaw.ts says where that leaves the others,
// and the glass, the names and the press targets all read the same shapes.
//
// A removed meeting leaves a bead where it was. The bead keeps the meeting, and a
// press on it gives the meeting back. While another meeting lies there it hides.
//
// Without a renderer there are no frames to move in, so each piece goes straight to
// where it belongs and the page works the same.
//
// Ownership: GlassBlock moves each piece, GlassField draws them all, and
// liquidCalendarHands.ts reads the fingers. React hears only of changes to the list.
import { requestGpuFrame, type SurfaceFrameContext } from '@petepetrash/munari/gpu'
import { stretchPast } from '../../behaviors/glassBody'
import type { GlassBox, GlassEdge, GlassGrip } from '../../behaviors/glassBlock'
import { glassFeel } from '../../behaviors/glassFeel'
import { coverPieces } from './liquidCalendarCover'
import { GlassField, MOST_PIECES, type FieldUniforms } from './liquidCalendarField'
import { arrange, fits, QUARTER, roomAround, SHORTEST, snap, type Placed, type PlanSize, type Span } from './liquidCalendarLaw'
import { meetings, nameOf, OPENS, titleOf } from './liquidCalendarMeetings'
import { Letters } from './liquidCalendarLetters'
import { Neighbors } from './liquidCalendarNeighbors'
import { Piece, type PieceHold } from './liquidCalendarPieces'
import { cutAt, firstFree, placeAt } from './liquidCalendarPlaces'
import { boxOf, INSET, sizeOf, spanOf, type PlanView } from './liquidCalendarView'

export const CANVAS = 'liquid-calendar'

/** A meeting or a bead as the page shows it. */
export interface Booked {
  readonly piece: Piece
  readonly name: string
}

/** An edge past what it can do gives this far, in px. */
const EDGE_GIVES = 26
// Where a let go piece would come to rest decides where it lands. An edge glides less than a whole piece.
const AHEAD = { carried: 0.11, stretched: 0.05 }
const LONGEST_STEP = 1 / 240
// How far fingers squeeze a meeting below its shortest before it pops, in px, and where it comes back.
// A finger that stops at the shortest length is a whole fingertip away from the pop.
const POPS = { at: 44, back: 24 }
/** Half a bead, in px. */
const BEAD = 18
/** How fast two halves part and a meeting too short to cut shakes, in px a second. */
const RECOIL = 420

export class RoomsScene {
  /** Every meeting and bead, also those in rooms that a narrow plan leaves out. */
  private readonly all: Piece[]
  private shown: Piece[] = []
  private size: PlanSize
  private field: GlassField
  private readonly neighbors = new Neighbors()
  private order: number[] = []
  private placed: Placed[] = []
  private made = 0
  private isDrawn = false
  /** The page frame that puts the pieces in place while nothing draws them. */
  private arrival = 0
  private readonly words = new Letters(() => this.cover())

  constructor(public view: PlanView, private readonly booked: (list: readonly Booked[]) => void) {
    this.size = sizeOf(view)
    this.field = new GlassField(view.w, view.h)
    this.all = meetings.map(({ id, title, room, start, hours }) => {
      const wish = { left: room, right: room + 1, top: start - OPENS, bottom: start - OPENS + hours }
      return new Piece(id, title, wish, boxOf(view, wish), this.corner)
    })
    this.show()
  }

  get pieces(): readonly Piece[] {
    return this.shown
  }
  private get corner(): number {
    return this.view.isWide ? 36 : 26
  }

  // ── Places ─────────────────────────────────────────────────────────────────
  private show() {
    this.shown = this.all.filter(({ wish }) => wish.left < this.size.rooms)
    this.placed = this.arrange()
  }
  /** Lays the same plan over a page of another size. */
  resize(view: PlanView) {
    if (view === this.view) return
    this.view = view
    this.size = sizeOf(view)
    this.field = new GlassField(view.w, view.h)
    this.show()
    for (const piece of this.shown) piece.block.put(this.goalOf(piece), this.corner)
    this.report()
  }

  private arrange(): Placed[] {
    const there = this.shown.filter(({ state }) => state === 'there')
    const wishes = there.map(({ id, wish }) => ({ id, span: { ...wish, right: Math.min(wish.right, this.size.rooms) } }))
    const pushes = new Map(there.map(({ id, sides, passes, hold }) => [id, { sides, passes, isHeld: hold !== null }]))
    const isHeld = (id: number) => pushes.get(id)?.isHeld === true
    // What a finger holds has its way over what was put down after it was taken.
    const order = [...this.order.filter((id) => !isHeld(id)), ...this.order.filter(isHeld)]
    return arrange(this.size, wishes, order, pushes)
  }
  placeOf({ id, wish }: Piece): Span {
    return this.placed.find((item) => item.id === id)?.span ?? wish
  }
  /** The box a meeting is on its way to. */
  boxOf(piece: Piece): GlassBox {
    return boxOf(this.view, this.placeOf(piece))
  }
  private touch({ id }: Piece) {
    this.order = [...this.order.filter((item) => item !== id), id]
    for (const { sides } of this.all) sides.delete(id)
  }

  /** Where a piece belongs: its meeting's place, or a bead in the middle of it. */
  private goalOf(piece: Piece): GlassBox {
    const box = this.boxOf(piece)
    if (piece.state === 'there') return box
    const around = piece.hold ? boxOf(this.view, piece.wish) : box
    const x = (around.left + around.right) / 2
    const y = (around.top + around.bottom) / 2
    piece.coveredBy = piece.hold ? null : this.placed.find(({ span }) => {
      const { left, right, top, bottom } = boxOf(this.view, span)
      return x > left - BEAD && x < right + BEAD && y > top - BEAD && y < bottom + BEAD
    })?.id ?? null
    const half = piece.state === 'leaving' || piece.coveredBy !== null ? 0 : BEAD
    return { left: x - half, right: x + half, top: y - half, bottom: y + half }
  }

  /** The box of a held piece, with resistance past what it can do. */
  private held(piece: Piece): GlassBox {
    const { view, size } = this
    const plan = boxOf(view, { left: 0, right: size.rooms, top: 0, bottom: size.hours })
    const want = piece.block.wanted()
    const ease = (n: number, low: number, high: number, give: number) => {
      const inside = Math.min(Math.max(low, high), Math.max(low, n))
      return inside + stretchPast(n - inside, give).offset
    }
    if (piece.block.carried) {
      const width = want.right - want.left
      const height = want.bottom - want.top
      const left = ease(want.left, plan.left, plan.right - width, glassFeel.edge.give)
      const top = ease(want.top, plan.top, plan.bottom - height, glassFeel.edge.give)
      return { left, right: left + width, top, bottom: top + height }
    }
    const reach = boxOf(view, { left: 0, right: size.rooms, ...roomAround(size, this.placed, piece.id, piece.sides) })
    // Squeezed past its least, only an edge under a finger gives. With both held they meet halfway.
    const squeeze = (low: GlassEdge, high: GlassEdge, least: number) => {
      const short = want[high] - want[low] - least
      const back = short < 0 ? stretchPast(short, EDGE_GIVES).offset - short : 0
      const share = !piece.block.holds(low) ? 0 : piece.block.holds(high) ? 0.5 : 1
      return [
        ease(want[low] - back * share, reach[low], reach[high], EDGE_GIVES),
        ease(want[high] + back * (1 - share), reach[low], reach[high], EDGE_GIVES),
      ] as const
    }
    const [left, right] = squeeze('left', 'right', view.column - 2 * INSET)
    const [top, bottom] = squeeze('top', 'bottom', this.shortest)
    return { left, right, top, bottom }
  }
  private get shortest(): number {
    return SHORTEST * this.view.hour - 2 * INSET
  }

  /** Puts a meeting down. It stays where it was when the others have no room left for it. */
  private put(piece: Piece, span: Span, passes = piece.passes): boolean {
    const before = { wish: piece.wish, order: this.order, passes: piece.passes, sides: this.all.map((other) => ({ other, known: new Map(other.sides) })) }
    piece.wish = span
    piece.passes = passes
    this.touch(piece)
    const placed = this.arrange()
    const isPossible = fits(this.size, placed)
    if (isPossible) this.placed = placed
    else {
      ;({ wish: piece.wish, order: this.order, passes: piece.passes } = before)
      // Trying the new place made the others forget this one too.
      for (const { other, known } of before.sides) other.sides = known
    }
    piece.isSent = true
    return isPossible
  }

  // ── Holding ────────────────────────────────────────────────────────────────
  /** Lets fingers hold a meeting. `box` is where it is going when it is on its way. */
  take(piece: Piece, hold: PieceHold, grips: readonly GlassGrip[], box?: GlassBox) {
    // It takes hold of the place it has, which a neighbor may have pushed it to.
    if (!piece.hold) piece.wish = this.placeOf(piece)
    piece.hold = hold
    piece.block.press(grips, box)
    piece.passes = piece.block.carried
    this.touch(piece)
    // A pull can end before the next frame, and by then it has to know whom it pushes.
    this.placed = this.arrange()
    this.wake()
  }
  /** Lets go of a meeting. It lands ahead by its speed, unless `isThrown` is off. */
  letGo(piece: Piece, hold: PieceHold, { isReleased, isThrown = true }: { readonly isReleased: boolean; readonly isThrown?: boolean }) {
    const { speed, carried } = piece.block
    const ahead = isThrown ? (carried ? AHEAD.carried : AHEAD.stretched) : 0
    const box = this.held(piece)
    const thrown = spanOf(this.view, {
      left: box.left + speed.left * ahead,
      right: box.right + speed.right * ahead,
      top: box.top + speed.top * ahead,
      bottom: box.bottom + speed.bottom * ahead,
    })
    const reach = roomAround(this.size, this.placed, piece.id, piece.sides)
    const rest = carried ? thrown : { ...thrown, top: Math.max(thrown.top, reach.top), bottom: Math.min(thrown.bottom, reach.bottom) }
    piece.hold = null
    piece.squeeze = 0
    piece.block.release()
    piece.wish = hold.before
    if (piece.state === 'there' && !isReleased && hold.isNew) piece.state = 'leaving'
    if (piece.state !== 'there') piece.block.gather()
    const lands = piece.state === 'there' && isReleased && this.put(piece, snap(this.size, rest, carried))
    if (!lands) this.placed = this.arrange()
    piece.isSent = true
    this.report()
  }

  // ── Making, cutting and removing ───────────────────────────────────────────
  /** Makes a meeting at a point of the page, or in the first free hour. It swells out of that point. */
  make(at?: { readonly x: number; readonly y: number }): Piece | null {
    const { view, size } = this
    const point = at && spanOf(view, { left: at.x, right: at.x, top: at.y, bottom: at.y })
    const span = point ? placeAt(size, this.placed, (point.left + point.right) / 2, (point.top + point.bottom) / 2) : firstFree(size, this.placed)
    if (!span || this.isFull) return null
    const box = boxOf(view, span)
    const { x, y } = at ?? { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 }
    const piece = this.add(titleOf(this.made), span, { left: x - 2, right: x + 2, top: y - 2, bottom: y + 2 })
    if (!this.put(piece, span)) {
      this.drop(piece)
      return null
    }
    this.made++
    piece.block.swell()
    this.report()
    return piece
  }
  /** Meetings in rooms that are left out count too, because a wider page shows them again. */
  private get isFull(): boolean {
    return this.all.length >= MOST_PIECES
  }
  private add(title: string, wish: Span, box: GlassBox, after?: Piece): Piece {
    const piece = new Piece(Math.max(...this.all.map(({ id }) => id)) + 1, title, wish, box, this.corner)
    for (const list of [this.all, this.shown]) list.splice(after ? list.indexOf(after) + 1 : list.length, 0, piece)
    return piece
  }
  private drop(piece: Piece) {
    for (const list of [this.all, this.shown]) list.splice(list.indexOf(piece), 1)
  }

  /** Cuts a meeting in two at a height on the page, or in the middle. One too short for two shakes. */
  cut(piece: Piece, y?: number): boolean {
    if (piece.hold || piece.state !== 'there') return false
    const span = this.placeOf(piece)
    const hour = y === undefined ? (span.top + span.bottom) / 2 : (y - this.view.top) / this.view.hour
    const at = this.isFull ? null : cutAt(span, hour)
    if (at === null) {
      piece.block.flick('left', -RECOIL)
      piece.block.flick('right', RECOIL)
      this.wake()
      return false
    }
    const { box } = piece.block
    const edge = y ?? this.view.top + at * this.view.hour
    const later = this.add(piece.title, { ...span, top: at }, { ...box, top: edge }, piece)
    piece.wish = { ...span, bottom: at }
    piece.block.put({ ...box, bottom: edge }, this.corner)
    later.sides = new Map(piece.sides)
    later.passes = piece.passes
    for (const half of [piece, later]) {
      half.isSent = true
      half.block.swell()
      this.touch(half)
    }
    piece.block.flick('bottom', -RECOIL)
    later.block.flick('top', RECOIL)
    this.placed = this.arrange()
    this.report()
    return true
  }

  /** Takes a meeting out of the plan. Its glass draws together to a bead. */
  remove(piece: Piece) {
    if (piece.hold || piece.state !== 'there') return
    piece.wish = this.placeOf(piece)
    piece.state = 'bead'
    piece.isSent = true
    piece.block.gather()
    this.placed = this.arrange()
    this.report()
  }
  /** Gives a bead's meeting back where it was. Returns where it goes, or null when the day has no room left. */
  restore(piece: Piece): GlassBox | null {
    piece.state = 'there'
    piece.block.swell()
    if (this.put(piece, piece.wish)) {
      this.report()
      return boxOf(this.view, piece.wish)
    }
    piece.state = 'bead'
    this.wake()
    return null
  }

  /** Moves a meeting, or its end and its right side, by rooms and quarter hours. */
  step(piece: Piece, byRooms: number, byQuarters: number, stretches: boolean) {
    if (piece.hold || piece.state !== 'there') return
    const { left, right, top, bottom } = this.placeOf(piece)
    const down = byQuarters * QUARTER
    const next = stretches
      ? { left, right: right + byRooms, top, bottom: bottom + down }
      : { left: left + byRooms, right: right + byRooms, top: top + down, bottom: bottom + down }
    const isPossible = next.left >= 0 && next.right <= this.size.rooms && next.right > next.left
      && next.top >= 0 && next.bottom <= this.size.hours && next.bottom - next.top >= SHORTEST
    if (isPossible) this.put(piece, next, !stretches)
    this.report()
  }
  /** One piece stirs, as if touched. It is the plan's only invitation. */
  stir() {
    const piece = this.shown.find(({ title }) => title === 'Design crit')
    const isIdle = this.shown.every(({ hold }) => hold === null) && this.order.length === 0
    if (!piece || !isIdle) return
    piece.block.flick('bottom', 520)
    this.wake()
  }

  report() {
    this.booked(this.shown.filter(({ state }) => state !== 'leaving').map((piece) => ({
      piece,
      name: (piece.state === 'bead' ? 'Bring back ' : '') + nameOf(piece.title, this.placeOf(piece)),
    })))
    this.wake()
  }

  // ── Frames ─────────────────────────────────────────────────────────────────
  /** Says whether the glass is on the page. Until then, and after it is lost, the pieces don't wait for its frames. */
  setDrawn(isDrawn: boolean) {
    this.isDrawn = isDrawn
    this.wake()
  }
  /** Something changed, so the next frame has to show it. */
  wake() {
    requestGpuFrame(CANVAS)
    if (this.isDrawn || this.arrival) return
    this.arrival = requestAnimationFrame(() => {
      this.arrival = 0
      if (!this.isDrawn) this.arrive()
    })
  }
  private arrive() {
    this.aim()
    for (const { block } of this.shown) block.arrive()
    this.finish()
    this.cover()
  }
  /** Reads the shapes the pieces have now, and takes out the ones that are gone. */
  private finish() {
    this.neighbors.join(this.shown, this.view.hour)
    for (const piece of [...this.shown]) if (piece.state === 'leaving' && !this.isSeen(piece)) this.drop(piece)
  }
  draw(ctx: SurfaceFrameContext<FieldUniforms>): boolean {
    const isMoving = this.advance(ctx.dtMs)
    const pieces = this.shown.filter((piece) => this.isSeen(piece))
    this.field.draw(ctx, pieces.map((piece) => ({ ...this.neighbors.shapeOf(piece), over: piece.over.value })), (i, j) => {
      const a = pieces[i]
      const b = pieces[j]
      return a && b ? this.neighbors.reachOf(a, b) : 0
    })
    this.cover()
    return isMoving
  }
  private isSeen(piece: Piece): boolean {
    const { left, right } = piece.block.box
    return piece.state === 'there' || right - left > 3
  }
  /** Lays each button over its glass. */
  cover() {
    coverPieces(this.view, this.shown.map((piece) => ({ piece, shape: this.neighbors.shapeOf(piece), span: this.placeOf(piece), isSeen: this.isSeen(piece) })), this.words)
  }

  /** Reads the fingers, and sends each piece where that leaves it. */
  private aim() {
    for (const piece of this.shown) if (piece.hold) this.follow(piece)
    this.placed = this.arrange()
    const newest = this.order.at(-1)
    const isAnyHeld = this.shown.some(({ hold }) => hold)
    for (const piece of this.shown) {
      piece.block.aim(this.goalOf(piece), piece.isSent || piece.state !== 'there')
      if (piece.id !== newest && isAnyHeld) piece.block.yields()
      piece.isSent = false
    }
  }
  /** A held meeting goes where its fingers are. Squeezed too far it pops, and swells again when they open. */
  private follow(piece: Piece) {
    const { block } = piece
    const want = block.wanted()
    // A bead's own edges are close together, so an edge no finger has is read from the meeting.
    const own = boxOf(this.view, piece.wish)
    const length = (block.holds('bottom') ? want : own).bottom - (block.holds('top') ? want : own).top
    const past = block.carried ? 0 : this.shortest - length
    piece.squeeze = Math.min(1, Math.max(0, past / POPS.at))
    const pops = piece.state === 'there' && past > POPS.at
    const swells = piece.state === 'bead' && past < POPS.back
    if (pops || swells) {
      piece.state = pops ? 'bead' : 'there'
      piece.isSent = true
      if (pops) piece.block.gather()
      else piece.block.swell()
    }
    if (piece.state === 'there') piece.wish = spanOf(this.view, this.held(piece))
  }

  private advance(dtMs: number): boolean {
    this.aim()
    const count = Math.max(1, Math.ceil(dtMs / 1000 / LONGEST_STEP))
    const seconds = dtMs / 1000 / count
    let isMoving = false
    for (let i = 0; i < count; i++) {
      isMoving = this.neighbors.step(seconds)
      for (const { block, over, isOver, state } of this.shown) {
        isMoving = block.advance(seconds, count - i) || isMoving
        isMoving = over.step(isOver || state === 'bead' ? 1 : 0, glassFeel.clear.up, seconds) || isMoving
      }
    }
    isMoving = this.neighbors.meet(this.shown, this.placed, this.order) || isMoving
    this.finish()
    return isMoving || this.shown.some(({ state, hold }) => state === 'leaving' || hold !== null)
  }
}
