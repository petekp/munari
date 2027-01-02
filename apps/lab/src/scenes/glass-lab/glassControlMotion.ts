// Control response — the next contact takes over the moving shape before resetting its drag history.
import { Axis, LensPress, solid, labeled } from './glassControlPress'

export type Kind = 'switch' | 'slider' | 'segments'
export type Input = [deliveryMs: number, x: number, y: number, phase: number, sampledMs?: number]

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const unit = (x: number) => clamp(x, 0, 1)
const blend = (a: number, b: number, t: number) => a + (b - a) * t
function extent(kind: Kind) {
  return kind === 'switch' ? 11 : kind === 'slider' ? 129.5 : 100
}
const atPosition = (kind: Kind, v: number) => (2 * v - 1) * extent(kind)
export const initial = (k: Kind, reverse = false) =>
  k === 'slider' ? (reverse ? 0.78 : 0.22) : reverse ? 1 : 0
const pulse = (t: number, at: number, width: number) =>
  Math.exp(-0.5 * ((t - at) / width) ** 2) / (width * 2.506628)

const controllerDelay = { switch: 31, slider: 4, segments: 0 }
export class Response {
  readonly position: Axis
  readonly press: LensPress
  readonly track: Axis
  readonly segments: boolean
  readonly toggle: boolean
  readonly slider: boolean
  value: number
  startValue: number
  down = false
  pendingSegment = false
  tapTime = -Infinity
  tapDistance = 0
  pressStart = -Infinity
  origin = 0
  start = 0
  last = 0
  travel = 0
  slip = 0
  sampleTime = 0
  velocity = 0
  private residual?: { stretch: Axis; compression: Axis; offset: Axis }
  trail: { time: number; distance: number }[] = []
  constructor(
    public kind: Kind,
    v = initial(kind),
  ) {
    this.position = new Axis(atPosition(kind, v))
    this.track = new Axis(v)
    this.segments = kind === 'segments'
    this.toggle = kind === 'switch'
    this.slider = kind === 'slider'
    this.press = new LensPress(this.segments ? labeled : solid)
    this.value = this.startValue = v
  }
  input([t, x, y, phase, sampled = t]: Input) {
    this.press.advance(t)
    if (phase === 0) {
      this.begin(t, x, sampled)
      return
    }
    if (!this.down) return
    if (this.pendingSegment) {
      this.finishSelection(t, x, y, phase)
      return
    }
    const dx = x - this.origin
    const diff = x - this.last
    if (diff !== 0 && phase !== 4) {
      this.move(t, x, dx, diff, sampled)
    }
    if (phase !== 3 && phase !== 4) return
    this.release(t, dx, phase)
  }
  private begin(t: number, x: number, sampled: number) {
    if (this.slider && Math.abs(x - this.position.at(t).value) > 24) return
    this.startValue = this.value
    const position = this.position.at(t).value
    this.pendingSegment = this.segments && Math.abs(x - position) > 50
    if (!this.pendingSegment) this.takeOver(t)
    this.pressStart = t
    this.down = true
    this.origin = this.last = x
    this.start = position
    this.slip = this.travel = this.velocity = 0
    this.sampleTime = sampled
    if (!this.pendingSegment) this.press.begin(t, controllerDelay[this.kind])
  }
  private finishSelection(t: number, x: number, y: number, phase: number) {
    if (phase !== 3 && phase !== 4) return
    this.pendingSegment = false
    this.down = false
    if (phase === 4 || Math.abs(y) > 50) return
    const destination = clamp(Math.round(x / 100), -1, 1) * 100
    this.value = destination / 200 + 0.5
    if (this.position.state.target === destination) return
    this.takeOver(t)
    this.tapDistance = destination - this.position.at(t).value
    this.tapTime = t
    this.press.begin(t, controllerDelay[this.kind])
    this.position.aim(t, destination, 16, 14.05, 0)
    this.press.end(t, 235)
  }
  private move(t: number, x: number, dx: number, diff: number, sampled: number) {
    this.trail = this.trail.filter((e) => t - e.time < 750)
    this.trail.push({ time: t, distance: Math.abs(diff) })
    this.last = x
    this.travel = Math.max(this.travel, Math.abs(dx))
    if (this.slider) {
      const dt = Math.max(1, sampled - this.sampleTime)
      this.velocity += ((875 * diff) / dt - this.velocity) * (1 - Math.exp(-dt / 30))
      this.sampleTime = sampled
      if (this.travel <= 10 || Math.abs(this.slip) < 10) this.slip = clamp(this.slip + diff, -10, 10)
      if (this.travel > 10) {
        const next = clamp(this.start + (dx - this.slip) * 0.875, -129.5, 129.5)
        this.position.snap(t, next)
        this.value = next / 259 + 0.5
      }
    } else if (this.toggle) {
      const proposed = this.start + dx
      const limited = clamp(proposed, -11, 11)
      this.position.aim(t, limited + 4 * Math.tanh((proposed - limited) * 0.14), 17, 15)
      if (Math.abs(proposed) > 10 && this.travel > 7 && this.track.state.target !== Number(proposed > 0)) {
        this.track.aim(t + 75, Number(proposed > 0), 8.45, 5.35, 0)
      }
    } else {
      const next = this.start + dx * 1.018
      const stop = clamp(next, -100, 100)
      this.position.aim(t, stop + 7 * Math.tanh((next - stop) / 28), 28, 28)
    }
  }
  private release(t: number, dx: number, phase: number) {
    this.down = false
    if (phase === 4) this.value = this.startValue
    else if (this.toggle) this.value = this.travel < 10 ? 1 - this.startValue : Number(this.start + dx > 0)
    else if (this.segments) this.value = (clamp(Math.round((this.start + dx) / 100), -1, 1) + 1) / 2
    else {
      if (this.travel > 10 && Math.abs(this.velocity) >= 88)
        this.value = unit(this.value + (this.velocity * 0.098) / 259)
    }
    const target = atPosition(this.kind, this.value)
    const tap = this.toggle && this.travel < 3 && phase === 3 && t - this.pressStart < 240
    if (tap) {
      this.tapTime = t
      this.tapDistance = target - this.start
    }
    this.press.end(t, tap ? Math.max(3, this.pressStart + 240 - t) : 3)
    if (this.slider && phase === 3 && this.travel > 10) {
      this.position.aim(t + 17, target, 15.7, 15.7)
      const coast = clamp(this.velocity, -530, 530)
      const velocity = target === 129.5 || target === -129.5 ? 0 : coast
      this.position.state = { ...this.position.state, velocity }
    } else this.position.aim(t, target, 23, 23)
    if (this.toggle && this.track.state.target !== this.value) this.track.aim(t, this.value, 13, 12, 0)
  }
  private takeOver(t: number) {
    const tapping = t - this.tapTime < 820
    if (!tapping && !this.trail.length && !this.residual) return
    const { lift, liftVelocity } = this.press.sample(t)
    const d = this.deformation(t, lift, liftVelocity)
    const carry = (value: number, velocity: number) => this.press.carry(t, value, velocity)
    this.residual = {
      stretch: carry(d.stretch, d.stretchSpeed),
      compression: carry(d.compression, d.compressionSpeed),
      offset: carry(d.offset, d.offsetSpeed),
    }
    if (tapping) {
      const { value } = this.position.at(t)
      this.position.aim(t, value, this.position.rate, this.position.drag)
    }
    this.tapTime = -Infinity
    this.trail = []
  }

  private dragStrain(t: number, lift: number, liftVelocity: number) {
    let strain = 0
    let speed = 0
    for (const { time, distance } of this.trail) {
      const age = t - time
      if (age >= 810) continue
      const growth = pulse(age, 190, 50)
      const decay = pulse(age, 435, 76)
      strain += distance * 0.21 * (growth - decay)
      speed += distance * 0.21 * 1000 * (((190 - age) * growth) / 50 ** 2 - ((435 - age) * decay) / 76 ** 2)
    }
    if (Math.abs(strain) >= 0.115) speed = 0
    strain = clamp(strain, -0.115, 0.115)
    const liftSpeed = lift > 0 && lift < 1 ? liftVelocity : 0
    speed = speed * unit(lift) + strain * liftSpeed
    strain *= unit(lift)
    return { strain, speed }
  }

  private withResidual(
    t: number,
    stretch: number,
    speed: number,
    squeeze: number,
    offset: number,
    offsetSpeed: number,
  ) {
    const result = {
      stretch,
      compression: stretch * squeeze,
      offset,
      stretchSpeed: speed,
      compressionSpeed: speed * squeeze,
      offsetSpeed,
      settling: false,
    }
    if (!this.residual) return result
    const w = this.residual.stretch.at(t)
    const h = this.residual.compression.at(t)
    const x = this.residual.offset.at(t)
    result.stretch += w.value
    result.compression += h.value
    result.offset += x.value
    result.stretchSpeed += w.velocity
    result.compressionSpeed += h.velocity
    result.offsetSpeed += x.velocity
    result.settling = !!(w.velocity || h.velocity || x.velocity || w.value || h.value || x.value)
    return result
  }

  private deformation(t: number, lift: number, liftVelocity = 0) {
    let { strain, speed } = this.dragStrain(t, lift, liftVelocity)
    const baseW = this.segments ? 96 : 37,
      baseH = this.segments ? 28 : 24
    const fullW = this.segments ? 120 : this.toggle ? 58.1 : 57.35,
      fullH = this.segments ? 44 : this.toggle ? 38.4 : 37.2
    const age = t - this.tapTime
    const direction = Math.sign(this.tapDistance)
    const jumping = age >= 0 && age < 820
    let drift = 0
    let driftSpeed = 0
    if (jumping) {
      const distance = Math.abs(this.tapDistance)
      const bump = (at: number, sigma: number) => Math.exp(-0.5 * ((age - at) / sigma) ** 2)
      const [scale, peak, spread, rebound, tail] = this.segments
        ? [0.148, 230, 73, 485, 105]
        : [0.03, 175, 87, 448, 97]
      const first = bump(peak, spread)
      const second = bump(rebound, tail)
      const size = Math.sqrt(Math.min(1, distance / (this.segments ? 200 : 22)))
      strain += scale * (first - second) * size
      speed +=
        scale * size * 1000 * (((peak - age) * first) / spread ** 2 - ((rebound - age) * second) / tail ** 2)
      const shift = (this.segments ? 0.465 : 0.62) * direction
      drift = shift * blend(baseW, fullW, lift) * strain
      driftSpeed = shift * (blend(baseW, fullW, lift) * speed + (fullW - baseW) * liftVelocity * strain)
    }
    const squeeze = this.segments ? 1.14 : jumping ? 0.35 : 1
    const slide = this.slider ? 28 * (this.start < 0 ? 1 : -1) : 0
    return {
      ...this.withResidual(t, strain, speed, squeeze, drift + strain * slide, driftSpeed + speed * slide),
      jumping,
      baseW,
      baseH,
      fullW,
      fullH,
    }
  }

  sample(t: number) {
    const { lift, alpha, energy, impulse, returning, animating } = this.press.sample(t)
    const p = this.position.at(t)
    const { stretch, compression, offset, jumping, settling, baseW, baseH, fullW, fullH } = this.deformation(
      t,
      lift,
    )
    const width = blend(baseW, fullW, lift) * (1 + stretch)
    const height = blend(baseH, fullH, lift) * (1 - compression)
    const x = p.value - offset - (this.toggle ? 0.17 * alpha : 0)
    return {
      x,
      y: this.toggle ? -0.16 * alpha : 0,
      width,
      height,
      alpha,
      energy,
      impulse,
      track: this.toggle ? unit(this.track.at(t).value) : p.value,
      value: this.value,
      returning,
      active:
        jumping ||
        animating ||
        Math.abs(p.velocity) > 0.001 ||
        settling ||
        Math.abs(stretch) > 0.00001 ||
        Math.abs(this.track.at(t).velocity) > 0.0001,
    }
  }
}
export type Pose = ReturnType<Response['sample']>
