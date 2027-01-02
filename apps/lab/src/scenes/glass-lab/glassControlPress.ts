// Lens springs — only an unstarted lift can adopt the first animation timestamp.
import { stepSpring, type SpringState } from '../../behaviors/spring'
function displayTime() {
  const value = globalThis.document?.timeline?.currentTime
  if (value == null) return null
  const ms = Number(value)
  return Number.isFinite(ms) ? ms : null
}

export class Axis {
  start = 0
  state: SpringState
  rate = 24
  drag = 24
  constructor(at: number) {
    this.state = { target: at, value: at, velocity: 0 }
  }
  at(t: number) {
    if (t <= this.start) return this.state
    return stepSpring(this.state, (t - this.start) / 1000, {
      stiffness: this.rate ** 2,
      damping: 2 * this.drag,
      precision: 0.00001,
      velocityPrecision: 0.0001,
    }).state
  }
  aim(t: number, target: number, rate: number, drag: number, impulse?: number) {
    const { value, velocity } = this.at(t)
    this.start = t
    this.state = { value, velocity: impulse == null ? velocity : impulse * (target - value), target }
    this.rate = rate
    this.drag = drag
  }
  snap(t: number, x: number) {
    this.start = t
    this.state = { value: x, target: x, velocity: 0 }
  }
}

type Profile = { lift: [number, number, number]; lower: [number, number, number] }
export const solid: Profile = { lift: [23.15, 14.65, 18], lower: [12.45, 8.75, 1.65] }
export const labeled: Profile = { lift: [25, 25, 0], lower: [25, 24, 0] }

export class LensPress {
  private readonly growth = new Axis(0)
  private readonly clarity = new Axis(0)
  private readonly refraction = new Axis(0)
  private readonly returning = new Axis(0)
  private raiseAt = Infinity
  private lowerAt = Infinity
  private pressed = false
  private awaitingDraw = false
  constructor(private readonly settings: Profile) {}

  begin(now: number, delay: number) {
    this.advance(now)
    this.lowerAt = Infinity
    if (!this.pressed) {
      this.raiseAt = now + delay
      this.awaitingDraw = true
    }
  }
  end(now: number, after: number) {
    this.advance(now)
    this.lowerAt = now + after
    if (this.raiseAt >= this.lowerAt) {
      this.raiseAt = Infinity
      this.awaitingDraw = false
    }
  }

  advance(now: number) {
    if (now >= this.raiseAt) {
      this.awaitingDraw = false
      const [rate, deceleration, launch] = this.settings.lift
      for (const axis of [this.growth, this.clarity]) {
        const { value, velocity } = axis.at(this.raiseAt)
        axis.aim(this.raiseAt, 1, rate, deceleration)
        axis.state = { ...axis.state, velocity: velocity + Math.max(0, 1 - value) * launch }
      }
      if (this.clarity.state.value <= 0.001) {
        this.returning.snap(this.raiseAt, 0)
        this.refraction.snap(this.raiseAt, 1)
        this.refraction.aim(this.raiseAt, 0, rate, deceleration, launch)
      } else {
        this.refraction.aim(this.raiseAt, 0, rate, deceleration)
      }
      this.returning.aim(this.raiseAt, 0, rate * 2, rate * 2, 0)
      this.pressed = true
      this.raiseAt = Infinity
    }
    if (now >= this.lowerAt) {
      this.growth.aim(this.lowerAt, 0, ...this.settings.lower)
      this.clarity.aim(this.lowerAt, 0, 15.67, 15.63, 0)
      this.refraction.aim(this.lowerAt, 0, 15.67, 15.63)
      const rate = this.settings.lift[0] * 2
      this.returning.aim(this.lowerAt, 1, rate, rate, 0)
      this.pressed = false
      this.lowerAt = Infinity
    }
  }

  carry(now: number, value: number, velocity: number) {
    const axis = new Axis(value)
    const [rate, drag] = this.settings.lift
    axis.aim(now, 0, rate, drag)
    axis.state = { ...axis.state, velocity }
    return axis
  }

  sample(now: number) {
    if (this.awaitingDraw) {
      const tick = displayTime()
      if (tick !== null) this.raiseAt = Math.max(this.raiseAt, Math.min(tick, now))
      this.awaitingDraw = false
    }
    this.advance(now)
    const { value: lift, velocity: liftVelocity } = this.growth.at(now)
    const energy = this.clarity.at(now).value
    const impulse = this.refraction.at(now).value
    const returning = this.returning.at(now).value
    const alpha = Math.min(1, Math.max(0, energy))
    const target = Number(this.pressed)
    const pending = Number.isFinite(this.raiseAt) || Number.isFinite(this.lowerAt)
    const animating =
      pending ||
      Math.abs(lift - target) > 0.0001 ||
      Math.abs(energy - target) > 0.0001 ||
      Math.abs(impulse) > 0.0001
    return { lift, liftVelocity, energy, alpha, impulse, returning, animating }
  }
}
