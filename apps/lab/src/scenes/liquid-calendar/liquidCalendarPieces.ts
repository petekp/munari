// The pieces — one meeting's glass, and what two of them do when they come close.
//
// The law: pieces that start together and stand side by side flow into one, and
// all others keep clear. Joining and parting use the distances of glassFeel.ts.
import { Channel, type GlassPoint } from '../../behaviors/glassBody'
import { GlassBlock, type BlockShape, type GlassBox, type GlassEdge } from '../../behaviors/glassBlock'
import { glassFeel, stretchFeel } from '../../behaviors/glassFeel'
import type { Pushed, Span } from './liquidCalendarLaw'
import { INSET } from './liquidCalendarView'

const { near: JOINS_AT, far: PARTS_AT, neck: NECK } = glassFeel.join
// How far apart the two may start, in hours, to join and to stay joined. A quarter apart is two meetings.
const STARTS_WITH = 0.12
const STAYS_WITH = 0.5
/** The blend between two meetings that only touch. It closes no gap at rest. */
export const TOUCH = 8
/** The least gap between two pieces that swing, in px. */
const CLEAR = 2
/** How far two that flow together may run into each other, in px. */
const MELTS = 4
// An overlap up to the first length is a swing, and ends at once. Past the second, one piece is passing another.
const SWING = { most: 26, passing: 52 }

/** A finger on a meeting. */
export interface Finger {
  at: GlassPoint
  /** Ends its press with no release. */
  cancel(): void
}
export interface PieceHold {
  fingers: readonly Finger[]
  /** Where the meeting goes back to. */
  readonly before: Span
  /** It was made by this press, so calling the press off takes it away again. */
  readonly isNew: boolean
}

export class Piece {
  readonly block: GlassBlock
  readonly over = new Channel()
  isOver = false
  /** Sent to another place, which it springs to. */
  isSent = false
  /**
   * A removed meeting stays behind as a bead of glass that gives it back. A new one
   * that was called off draws together and is gone.
   */
  state: 'there' | 'bead' | 'leaving' = 'there'
  /** The meeting that lies where this bead would be. */
  coveredBy: number | null = null
  /** How far it is squeezed below its shortest, from 0 to 1 where it pops. */
  squeeze = 0
  hold: PieceHold | null = null
  /** The ones it pushes, which it remembers after it is put down. */
  sides = new Map<number, Pushed>()
  /** Whether it moved last, and may pass others, or stretched and only pushes them. */
  passes = true
  /** Takes the focus when its button appears. */
  wantsFocus = false
  node: HTMLButtonElement | null = null
  /** Its two words, as the page shows them. */
  name: HTMLElement | null = null
  time: HTMLElement | null = null
  shownTime = ''
  constructor(readonly id: number, readonly title: string, public wish: Span, box: GlassBox, corner: number) {
    this.block = new GlassBlock(glassFeel, stretchFeel, box, corner)
  }
}

export class Neck {
  joined = false
  readonly width = new Channel()
  gap = 0
  constructor(readonly a: Piece, readonly b: Piece) {}
  get reach(): number {
    const gap = Math.min(PARTS_AT, Math.max(0, this.gap))
    return Math.max(TOUCH, this.width.value * (2 * gap + 20 * (1 - gap / PARTS_AT)))
  }
  /** How far it is drawn out, from 0 to 1 where it parts. */
  get pull(): number {
    return this.width.value * Math.min(1, Math.max(0, (this.gap - 2 * INSET - 2) / (PARTS_AT - 2 * INSET - 2)))
  }
  /** Lets it widen or thin. Returns whether it still moves. */
  step(seconds: number): boolean {
    return this.width.step(this.joined ? 1 : 0, NECK, seconds)
  }
  /** Whether it joins by where the two stand, and how far apart they are. */
  read(a: BlockShape, b: BlockShape, hour: number) {
    const top = (shape: BlockShape) => shape.pose.y - shape.half.y
    this.gap = Math.abs(a.pose.x - b.pose.x) - a.half.x - b.half.x
    const apart = Math.abs(top(a) - top(b)) / hour
    const isBeside = this.gap > -a.half.x
    this.joined = isBeside && this.a.state === 'there' && this.b.state === 'there'
      && this.gap < (this.joined ? PARTS_AT : JOINS_AT) && apart < (this.joined ? STAYS_WITH : STARTS_WITH)
  }
}

/** How far the second of two pieces has to draw back an edge, or null when they are clear of each other. */
export function bumpOf(a: Span, b: Span, { half, pose }: BlockShape, other: BlockShape, isJoined: boolean): { readonly edge: GlassEdge; readonly by: number } | null {
  const clear = isJoined ? -MELTS : CLEAR
  const across = half.x + other.half.x + clear - Math.abs(pose.x - other.pose.x)
  const down = half.y + other.half.y + clear - Math.abs(pose.y - other.pose.y)
  if (across <= 0 || down <= 0) return null
  const isApartAcross = a.right <= b.left + 1e-6 || b.right <= a.left + 1e-6
  const isApartDown = a.bottom <= b.top + 1e-6 || b.bottom <= a.top + 1e-6
  const isBeside = isApartAcross && (!isApartDown || across < down)
  const overlap = isBeside ? across : down
  const share = 1 - Math.min(1, Math.max(0, (overlap - SWING.most) / (SWING.passing - SWING.most)))
  if (share === 0) return null
  const isBefore = isBeside ? b.left < a.left : b.top < a.top
  const edge = isBeside ? (isBefore ? 'right' : 'left') : isBefore ? 'bottom' : 'top'
  return { edge, by: (isBefore ? -1 : 1) * overlap * share }
}
