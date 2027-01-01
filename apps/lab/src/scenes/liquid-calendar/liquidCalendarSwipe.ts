// A swipe — a finger that runs across meetings and cuts them.
//
// The law: a swipe cuts a meeting it enters by one side and crosses. One that
// comes in from above or below runs along the meeting and cuts nothing. A finger
// that starts on a meeting holds it and never gets here, so a throw can't cut.
import type { GlassBox } from '../../behaviors/glassBlock'
import type { GlassPoint } from '../../behaviors/glassBody'

// How far across it has to come, as a share of the width. All the way would miss the swipes that stop short.
const CUTS_AT = 0.6
// A quick finger moves far between two events. It is followed in steps this long, in px.
const STEP = 4

export class Swipe {
  /** The meetings it is in, and the side it came in by. */
  private readonly inside = new Map<number, 'left' | 'right' | 'end'>()
  private readonly cut = new Set<number>()
  constructor(private at: GlassPoint) {}

  isIn(id: number): boolean {
    return this.inside.has(id)
  }

  /** Moves the finger on. Returns the meetings it has now cut, and how far down. */
  move(to: GlassPoint, boxes: readonly { readonly id: number; readonly box: GlassBox }[]): { readonly id: number; readonly y: number }[] {
    const from = this.at
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / STEP)
    const cuts: { readonly id: number; readonly y: number }[] = []
    for (let i = 1; i <= steps; i++) {
      const before = this.at
      this.at = { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }
      for (const { id, box } of boxes) if (this.crosses(id, box, before)) cuts.push({ id, y: this.at.y })
    }
    return cuts
  }

  private crosses(id: number, { left, right, top, bottom }: GlassBox, before: GlassPoint): boolean {
    const { x, y } = this.at
    if (x < left || x > right || y < top || y > bottom) {
      this.inside.delete(id)
      return false
    }
    const side = this.inside.get(id) ?? (before.x < left ? 'left' : before.x > right ? 'right' : 'end')
    this.inside.set(id, side)
    const deep = (side === 'left' ? x - left : right - x) / (right - left)
    if (side === 'end' || deep < CUTS_AT || this.cut.has(id)) return false
    this.cut.add(id)
    return true
  }
}
