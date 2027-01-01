// Glass body — how a piece of glass answers its motion: it stretches along its path
// and keeps its area, lifts under a finger, clears and glows.
//
// The law: one state holds the stretch, lift and glow. A renderer reads it and
// keeps no clock of its own, so light, shadow and bend can't drift from the shape.
// Every part carries its velocity through a press, a release and a catch, so none
// of them can jump.
//
// Ownership: a feel (glassFeel.ts) sets the numbers. glassBlock.ts holds the place
// and the size. The scene draws the pose.
import { stepSpring } from './spring'

export interface GlassPoint {
  readonly x: number
  readonly y: number
}

/** A spring by how fast it swings, in radians a second, and how soon it stops: 1 never overshoots. */
export interface GlassSpring {
  readonly rate: number
  readonly ratio: number
}

export interface GlassFeel {
  /** The finger's hold. At a steady speed the glass trails nothing. */
  readonly hold: GlassSpring
  /** Past an edge: how far a drag can pull the glass. */
  readonly edge: { readonly give: number }
  /** Stretch along the path. `most` is its limit as a natural logarithm and `speed` the px/s that reach half of it. `steady` is the share that lasts while the speed holds. */
  readonly stretch: GlassSpring & { readonly most: number; readonly speed: number; readonly steady: number }
  /** How the bend and the light slide after a move. */
  readonly flow: GlassSpring
  /** Growth while held. `kick` is the speed it starts with, in lifts a second. */
  readonly lift: { readonly grow: number; readonly up: GlassSpring & { readonly kick: number }; readonly down: GlassSpring }
  /** The change from solid to clear, and the dent under the finger. */
  readonly clear: { readonly up: GlassSpring; readonly down: GlassSpring }
  readonly glow: { readonly up: GlassSpring; readonly down: GlassSpring; readonly spread: GlassSpring }
  /** Two pieces: the gaps in px at which they join and part. */
  readonly join: { readonly near: number; readonly far: number; readonly neck: GlassSpring }
}

/** What a renderer draws. Lengths are in px. */
export interface GlassPose {
  readonly x: number
  readonly y: number
  /** The stretch as a symmetric matrix, [xx, xy, yy]. Its determinant is 1. */
  readonly stretch: readonly [number, number, number]
  readonly size: number
  readonly lift: number
  readonly clear: number
  /** Points where the glass is heading, up to 1 long. */
  readonly flow: GlassPoint
  /** The finger's place from the center, how bright its light is, and how far that has spread: 1 under a resting finger and up to 3 after a release. */
  readonly glow: GlassPoint & { readonly level: number; readonly reach: number }
}

export const PLACE = { precision: 0.02, velocityPrecision: 0.6 }
const SHAPE = { precision: 0.0002, velocityPrecision: 0.004 }

/** One spring-driven number. */
export class Channel {
  value = 0
  velocity = 0
  /** Moves toward `target` for `seconds` and says whether it still moves. */
  step(target: number, spring: GlassSpring, seconds: number, rest: typeof PLACE = SHAPE): boolean {
    const { state, active } = stepSpring({ value: this.value, velocity: this.velocity, target }, seconds, {
      stiffness: spring.rate * spring.rate,
      damping: 2 * spring.ratio * spring.rate,
      ...rest,
    })
    this.value = state.value
    this.velocity = state.velocity
    return active
  }
  set(value: number) {
    this.value = value
    this.velocity = 0
  }
}

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))
// UIScrollView's edge moves 0.55 px for the first px past it.
const EDGE_SLOPE = 0.55
/** How far a drag `length` past an edge moves the glass, and how fast for each px of drag. */
export function stretchPast(length: number, most: number) {
  if (length === 0) return { offset: 0, slope: 1 }
  if (most <= 0) return { offset: 0, slope: 0 }
  const reach = (Math.abs(length) * EDGE_SLOPE) / most + 1
  return { offset: most * (1 - 1 / reach) * Math.sign(length), slope: EDGE_SLOPE / (reach * reach) }
}

// On release the light evens out over the glass as it fades. Recorded from iOS 27.2's
// UIGlassEffect: 150 ms after the finger lifts, the far side is as bright as the near one.
const SPREAD_OUT = 3

/** What a step of the skin answers. */
export interface GlassMotion {
  readonly speed: GlassPoint
  readonly isHeld: boolean
  /** Extra stretch that makes it narrower and taller, or the opposite below zero. */
  readonly narrow: number
  /** How much of the stretch along its path it shows, from 0 to 1. */
  readonly stretches?: number
}

/** All of a piece that answers its motion: stretch, lift, clearness, bend and light. It has no place or size of its own. */
export class GlassSkin {
  private readonly along = new Channel()
  private readonly across = new Channel()
  private readonly flowX = new Channel()
  private readonly flowY = new Channel()
  private readonly slowX = new Channel()
  private readonly slowY = new Channel()
  private readonly raised = new Channel()
  private readonly cleared = new Channel()
  private readonly level = new Channel()
  private readonly reach = new Channel()
  private touch: GlassPoint = { x: 0, y: 0 }

  constructor(private readonly feel: GlassFeel) {}

  get lift(): number {
    return this.raised.value
  }

  /** A finger takes hold at a point from the center. */
  press(grip: GlassPoint) {
    this.touch = grip
    if (this.level.value < 0.05) this.reach.set(0)
    this.raised.velocity += this.feel.lift.up.kick * Math.max(0, 1 - this.raised.value)
  }

  /** Moves the light to a point from the center. */
  light(point: GlassPoint) {
    this.touch = point
  }

  step(seconds: number, { speed: { x: vx, y: vy }, isHeld, narrow, stretches = 1 }: GlassMotion): boolean {
    const { stretch, flow, lift, clear, glow } = this.feel
    // What the speed was a moment ago. The stretch answers the change, and keeps `steady` of the rest.
    const settling = { rate: 11, ratio: 1 }
    this.slowX.step(vx, settling, seconds, PLACE)
    this.slowY.step(vy, settling, seconds, PLACE)
    const ux = vx - (1 - stretch.steady) * this.slowX.value
    const uy = vy - (1 - stretch.steady) * this.slowY.value
    const fast = Math.hypot(ux, uy)
    const part = fast > 0 ? (stretches * stretch.most) / ((fast + stretch.speed) * fast) : 0
    const lead = 1 / (Math.hypot(vx, vy) + stretch.speed)
    const shown = isHeld ? 1 : 0
    const moving = [
      this.along.step(part * (ux * ux - uy * uy) - narrow, stretch, seconds),
      this.across.step(part * 2 * ux * uy, stretch, seconds),
      this.flowX.step(vx * lead, flow, seconds),
      this.flowY.step(vy * lead, flow, seconds),
      this.raised.step(shown, isHeld ? lift.up : lift.down, seconds),
      this.cleared.step(shown, isHeld ? clear.up : clear.down, seconds),
      this.level.step(shown, isHeld ? glow.up : glow.down, seconds),
      this.reach.step(isHeld ? 1 : SPREAD_OUT, glow.spread, seconds),
    ]
    return moving.includes(true)
  }

  pose({ x, y }: GlassPoint): GlassPose {
    const amount = Math.hypot(this.along.value, this.across.value)
    const grow = Math.cosh(amount)
    const lean = amount > 1e-6 ? Math.sinh(amount) / amount : 1
    const a = this.along.value * lean
    const b = this.across.value * lean
    return {
      x,
      y,
      stretch: [grow + a, b, grow - a],
      size: 1 + this.feel.lift.grow * this.raised.value,
      lift: this.raised.value,
      clear: clamp(this.cleared.value, 0, 1),
      flow: { x: this.flowX.value, y: this.flowY.value },
      glow: { ...this.touch, level: this.level.value, reach: this.reach.value },
    }
  }
}
