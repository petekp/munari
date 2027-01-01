// Neighbors — what pieces of glass do to each other where they meet.
//
// The law: two pieces that lie side by side flow together through a neck, and two
// that swing or swell never run into each other. liquidCalendarLaw.ts keeps their
// places apart. This keeps the moving glass apart.
import type { BlockShape } from '../../behaviors/glassBlock'
import type { Placed } from './liquidCalendarLaw'
import { bumpOf, Neck, TOUCH, type Piece } from './liquidCalendarPieces'

const keyOf = (a: Piece, b: Piece) => a.id + ' ' + b.id

export class Neighbors {
  private readonly necks = new Map<string, Neck>()
  private shapes = new Map<Piece, BlockShape>()

  /** How far apart two pieces still flow together, in px. */
  reachOf(a: Piece, b: Piece): number {
    return this.necks.get(keyOf(a, b))?.reach ?? TOUCH
  }
  /** A piece's shape in this frame. */
  shapeOf(piece: Piece): BlockShape {
    return this.shapes.get(piece) ?? piece.block.shape()
  }
  step(seconds: number): boolean {
    let isMoving = false
    for (const neck of this.necks.values()) isMoving = neck.step(seconds) || isMoving
    return isMoving
  }

  /**
   * Keeps pieces from running into each other. Their places are apart, so each pair
   * has a side on which they belong. The piece touched last stands, and the other
   * one's edge gives way.
   */
  meet(shown: readonly Piece[], placed: readonly Placed[], order: readonly number[]): boolean {
    const rank = new Map(order.map((id, i) => [id, i]))
    // Two that are held meet too. Neither was put down, so the later one stands.
    const rankOf = ({ id, hold }: Piece) => (rank.get(id) ?? -1) + (hold ? order.length : 0)
    const pieces = shown.filter(({ state }) => state === 'there').sort((a, b) => rankOf(b) - rankOf(a))
    const at = new Map(placed.map(({ id, span }) => [id, span]))
    let isTouching = false
    for (const [i, first] of pieces.entries()) {
      for (const second of pieces.slice(i + 1)) {
        const [a, b] = [at.get(first.id), at.get(second.id)]
        const isJoined = (this.necks.get(keyOf(first, second)) ?? this.necks.get(keyOf(second, first)))?.joined === true
        const bump = a && b && bumpOf(a, b, first.block.shape(), second.block.shape(), isJoined)
        if (!bump) continue
        isTouching = true
        second.block.bump(bump.edge, bump.by)
      }
    }
    return isTouching
  }

  /** Reads which neighbors flow together. A pull on a neck rounds both pieces, so that it thins. */
  join(shown: readonly Piece[], hour: number) {
    this.shapes = new Map(shown.map((piece) => [piece, piece.block.shape()]))
    const pulls = new Map<Piece, number>()
    for (const [i, a] of shown.entries()) {
      for (const b of shown.slice(i + 1)) {
        const key = keyOf(a, b)
        const [shapeA, shapeB] = [this.shapes.get(a), this.shapes.get(b)]
        if (!shapeA || !shapeB) continue
        const neck = this.necks.get(key) ?? new Neck(a, b)
        neck.read(shapeA, shapeB, hour)
        if (!neck.joined && neck.width.value === 0) {
          this.necks.delete(key)
          continue
        }
        this.necks.set(key, neck)
        for (const piece of [a, b]) pulls.set(piece, Math.max(pulls.get(piece) ?? 0, neck.pull))
      }
    }
    for (const piece of shown) piece.block.tension = Math.max(piece.squeeze, pulls.get(piece) ?? 0)
  }
}
