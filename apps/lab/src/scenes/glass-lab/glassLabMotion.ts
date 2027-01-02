// Capsule motion — the pointer owns position until release. The hit target
// and the glass use the same pose, even when a press interrupts a glide.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as Press,
  type KeyboardEvent,
} from 'react'
import { followPress, requestGpuFrame, type FollowedPress, type SurfaceFrameContext } from '@petepetrash/munari/gpu'
import { createSpringGroup, stepSpring } from '../../behaviors/spring'
import { useReducedMotion } from '../../lib/useReducedMotion'
import type { CapsuleUniforms } from './glassLabMaterial'

export const CANVAS = 'glass-lab'
export const invalidate = () => requestGpuFrame(CANVAS)
export const clamp = (n: number, l: number, h: number) => Math.max(l, Math.min(h, n))
export type Layout = { w: number; h: number }
type Point = { x: number; y: number }
const liquid = {
  size: 100,
  ratio: 2.55,
  shoulder: 72,
  edgeScale: 100,
  depthScale: 100,
  depth: 130,
  zoom: 0,
  frost: 1.4,
  dispersion: 0,
  sheen: 95,
  caustic: 32,
  diffuse: 0,
  fill: 100,
  spread: 80,
  shadow: 0,
  light: 270,
  elasticity: 82,
}
export const profiles = {
  Liquid: liquid,
  Optical: { ...liquid, shoulder: 39, zoom: 28, depth: 82, frost: 0, dispersion: 0.55, sheen: 86, shadow: 47, caustic: 26 },
  Satin: { ...liquid, shoulder: 50, depth: 100, frost: 12, diffuse: 100, sheen: 44, shadow: 100, caustic: 12 },
}
export type Profile = keyof typeof profiles
export type Optics = typeof liquid
const settle = { stiffness: 550, damping: 36, precision: 0.0005, velocityPrecision: 0.007 }
const releaseSpring = { ...settle, stiffness: 1024, damping: 64 }
const coastSeconds = 0.024
const baseRadius = ({ w, h }: Layout) => clamp(Math.min(w * 0.059, h * 0.094), 42, 102)
export const maximumSize = 143
export const maximumAspect = 3.6
const response = { stiffness: 455, damping: 26, precision: 0.0006, velocityPrecision: 0.012 }

function sizeOf(bounds: Layout, settings: Optics) {
  const { w, h } = bounds
  const r = (baseRadius(bounds) * settings.size) / 100
  const radius = Math.min(r, (w - 24) / (2 * settings.ratio), (h - 24) / 2)
  return { half: radius * settings.ratio, radius }
}
function constrain(point: Point, bounds: Layout, config: Optics) {
  const { half, radius } = sizeOf(bounds, config)
  const { top, bottom } = specimenLayout(bounds)
  const margin = clamp((bounds.h - 2 * radius - 18) / (top + bottom), 0, 1)
  return {
    x: clamp(point.x, half + 9, bounds.w - half - 9),
    y: clamp(point.y, top * margin + radius + 5, bounds.h - bottom * margin - radius - 5),
  }
}
export function specimenLayout({ w, h }: Layout) {
  const top = w <= 780 ? 54 : 66
  const bottom = w < 620 ? 78 : 94
  const room = Math.max(144, h - top - bottom)
  const ideal = clamp(w * (w < 620 ? 0.276 : 0.178), 91, 280)
  const count = clamp(Math.round(room / ideal), room > 310 ? 3 : 1, 11)
  const row = Math.round(room / count)
  const focus = Math.floor((count - 1) * 0.5)
  const first = count < 4 ? 2 - focus : 0
  return { top, bottom, room, row, focus, first }
}
function home(bounds: Layout, settings: Optics) {
  const { top, row, focus } = specimenLayout(bounds)
  const x = Math.min(bounds.w * (bounds.w < 650 ? 0.427 : 0.326), bounds.w * 0.058 + row * 1.81)
  return constrain({ x: Math.round(x), y: Math.round(top + row * (focus + 0.505)) }, bounds, settings)
}
function createMotion(bounds: Layout, settings: Optics) {
  const pos = home(bounds, settings)
  return {
    pos,
    parked: pos,
    bounds,
    atHome: true,
    vx: 0,
    vy: 0,
    pressing: false,
    travel: false,
    hover: false,
    lastMove: 0,
    touch: { x: 0, y: -25 },
    glide: { x: 0, y: 0 },
    options: createSpringGroup<keyof Optics>(settings, settle),
    body: createSpringGroup<keyof typeof resting>(resting, response),
  }
}

function glideToRest(motion: ReturnType<typeof createMotion>, dtMs: number, reduced: boolean) {
  if (motion.pressing) return false
  if (reduced) {
    motion.pos = motion.parked
    motion.glide = { x: 0, y: 0 }
    return false
  }
  const step = (axis: keyof Point) =>
    stepSpring(
      {
        value: motion.pos[axis],
        velocity: motion.glide[axis],
        target: motion.parked[axis],
      },
      dtMs * 0.001,
      releaseSpring,
    )
  const x = step('x')
  const y = step('y')
  motion.pos = { x: x.state.value, y: y.state.value }
  motion.glide = { x: x.state.velocity, y: y.state.velocity }
  return x.active || y.active
}

function controlsSide(point: Point, { w, h }: Layout) {
  if (w > 960) return point.x > w / 2 ? 'left' : 'right'
  return point.y > h / 2 ? 'top' : 'bottom'
}

const resting = { press: 0, lift: 0, over: 0, dx: 0, dy: 0, tilt: 0 }

// A fixed comparison and a moving lens share the same profile, reach and light.
export function drawCapsule(
  ctx: SurfaceFrameContext<CapsuleUniforms>,
  opt: Optics,
  center: Point,
  half: number,
  radius: number,
  interaction?: { response: typeof resting; touch: Point; elastic: number },
) {
  const b = interaction?.response ?? resting
  const elastic = interaction?.elastic ?? 0
  const hand = interaction?.touch ?? { x: 0, y: 0 }
  const size = 1 + elastic * (0.041 * b.lift - 0.018 * b.press + 0.007 * b.over)
  const hx = half * size
  const r = radius * size
  const stretchX = 1 + 0.052 * Math.abs(b.dx) - 0.013 * Math.abs(b.dy)
  const stretchY = 1 + 0.087 * Math.abs(b.dy) - 0.032 * Math.abs(b.dx)
  const angle = (opt.light * Math.PI) / 180
  const reach = r * (1 + 0.46 * b.lift * elastic)
  const rotatedEnd = Math.abs(Math.sin(b.tilt)) * hx * stretchX
  const width = hx * 2 * stretchX
  const height = r * 2 * stretchY
  ctx.setPose({
    x: center.x - ctx.viewport.width / 2,
    y: ctx.viewport.height / 2 - center.y,
    z: 0,
    sx: width + 2 * reach,
    sy: height + 2 * (rotatedEnd + reach),
  })
  // Apply manual adjustments after the radius-dependent limits. Otherwise
  // both sliders stop responding as soon as a large control reaches a limit.
  const edgeWidth = Math.min(20, Math.fround(r) * Math.fround(opt.shoulder / 100)) * (opt.edgeScale / 100)
  const depth = Math.min(60, Math.fround(r) * Math.fround(opt.depth / 100)) * (opt.depthScale / 100)
  ctx.setUniforms({
    shape: [hx, r, b.tilt, b.over],
    optics: [edgeWidth, depth, opt.zoom / 100, opt.dispersion / 100],
    finish: [opt.frost, opt.caustic / 100, opt.sheen / 100, opt.shadow / 100],
    impulse: [b.dx, b.dy, b.lift * elastic, b.press * elastic],
    touch: [
      hand.x,
      hand.y,
      elastic * b.over * clamp(hand.x / half, -1, 1),
      elastic * b.over * clamp(hand.y / radius, -1, 1),
    ],
    light: [Math.cos(angle), Math.sin(angle), stretchX, stretchY],
    response: [opt.diffuse / 100, opt.fill / 100, (opt.spread * Math.PI) / 180, opt.depthScale / 100],
  })
  return { width, height }
}

export function useCapsule(bounds: Layout, settings: Optics, visible: boolean) {
  const reduced = useReducedMotion()
  const [motion] = useState(() => createMotion(bounds, settings))
  const grip = useRef<HTMLButtonElement>(null)
  const press = useRef<FollowedPress | null>(null)
  const { w, h } = bounds
  useLayoutEffect(() => {
    if (motion.bounds.w !== w || motion.bounds.h !== h) {
      press.current?.cancel()
      const point = motion.atHome
        ? home(bounds, settings)
        : constrain({ x: (motion.pos.x * w) / motion.bounds.w, y: (motion.pos.y * h) / motion.bounds.h }, bounds, settings)
      motion.pos = point
      motion.parked = point
      motion.bounds = bounds
      motion.glide = { x: 0, y: 0 }
    }
    if (reduced) motion.options.snap(settings)
    else motion.options.setTargets(settings)
    motion.parked = constrain(motion.parked, bounds, settings)
    invalidate()
  }, [motion, bounds, settings, w, h, reduced])
  useEffect(() => () => press.current?.cancel(), [])
  const recenter = useCallback(() => {
    press.current?.cancel()
    motion.parked = home(bounds, settings)
    motion.atHome = true
    motion.vx = motion.vy = 0
    motion.glide = { x: 0, y: 0 }
    invalidate()
  }, [bounds, settings, motion])

  const draw = useCallback(
    (ctx: SurfaceFrameContext<CapsuleUniforms>) => {
      const m = motion
      const dt = ctx.dtMs
      const tuning = m.options.step(dt)
      const opt = m.options.values()
      const { half, radius } = sizeOf(bounds, opt)
      const aging = performance.now() - m.lastMove
      const damping = aging > 13 ? Math.exp(-Math.max(dt, 1) / 37) : 1
      m.vx *= damping
      m.vy *= damping
      const elastic = reduced ? 0 : opt.elasticity * 0.01
      const speedX = Math.tanh(m.vx / 1500) * elastic
      const speedY = Math.tanh(m.vy / 1300) * elastic
      const velocity = Math.hypot(m.vx, m.vy)
      const tone = m.pressing ? 1 : 0
      const targets = {
        press: tone,
        over: Number(m.hover || m.pressing),
        lift: m.travel && m.pressing ? 1 : 0,
        dx: speedX,
        dy: speedY,
        tilt: (speedY * 0.065 - speedX * 0.021) * clamp(-m.touch.x / half, -1, 1),
      }
      if (reduced) m.body.snap(targets)
      else m.body.setTargets(targets)
      const feeling = m.body.step(dt)
      const b = m.body.values()
      const sliding = glideToRest(m, dt, reduced)
      const local = constrain(m.pos, bounds, opt)
      const { width, height } = drawCapsule(ctx, opt, local, half, radius, { response: b, touch: m.touch, elastic })
      const node = grip.current
      if (node) {
        node.style.width = width + 'px'
        node.style.height = height + 'px'
        node.style.transform =
          'translate3d(' + local.x + 'px,' + local.y + 'px,0) translate(-50%,-50%) rotate(' + b.tilt + 'rad)'
        if (!m.pressing) {
          const side = controlsSide(local, bounds)
          if (node.dataset.controls !== side) node.dataset.controls = side
        }
        node.dataset.held = String(m.pressing)
        node.dataset.moving = String(tuning || sliding || feeling || velocity > 1)
      }
      return tuning || sliding || feeling || velocity > 1
    },
    [motion, bounds, reduced],
  )

  function hover(event: Press<HTMLButtonElement>) {
    if (motion.pressing || event.pointerType === 'touch') return
    const r = event.currentTarget.getBoundingClientRect()
    motion.touch = { x: event.clientX - r.x - r.width / 2, y: event.clientY - r.y - r.height / 2 }
    motion.hover = true
    invalidate()
  }
  function begin(event: Press<HTMLButtonElement>) {
    const m = motion
    if (!visible || !event.isPrimary || event.button !== 0 || press.current) return
    const el = event.currentTarget
    const { clientX, clientY } = event
    const r = el.getBoundingClientRect()
    const anchor = constrain(m.pos, bounds, m.options.values())
    const oldHome = m.atHome
    const initial = { x: clientX, y: clientY }
    let last = initial,
      stamp = event.timeStamp
    m.touch = { x: clientX - r.x - r.width / 2, y: clientY - r.y - r.height / 2 }
    m.glide = { x: 0, y: 0 }
    m.vx = m.vy = 0
    m.pressing = true
    m.travel = false
    const update = (point: PointerEvent) => {
      const x = point.clientX,
        y = point.clientY
      const dx = x - clientX,
        dy = y - clientY
      if (dx || dy) m.travel = true
      if (!m.travel || (x === last.x && y === last.y)) return
      const delta = clamp(point.timeStamp - stamp, 4, 70)
      const influence = 1 - Math.exp(-delta / 23)
      m.vx += (((x - last.x) * 1000) / delta - m.vx) * influence
      m.vy += (((y - last.y) * 1000) / delta - m.vy) * influence
      m.pos = constrain({ x: anchor.x + dx, y: anchor.y + dy }, bounds, m.options.values())
      m.parked = m.pos
      m.atHome = false
      last = { x, y }
      stamp = point.timeStamp
      m.lastMove = performance.now()
      invalidate()
    }
    const gesture = followPress(event.nativeEvent, {
      move: update,
      end(up) {
        if (up) update(up)
        press.current = null
        m.pressing = false
        const opt = m.options.values()
        const speed = Math.hypot(m.vx, m.vy)
        const gliding = up && m.travel && !reduced && performance.now() - m.lastMove < 55
        const coast = gliding
          ? (Math.min(coastSeconds, 42 / Math.max(1, speed)) * clamp((speed - 75) / 320, 0, 1) * opt.elasticity) / 100
          : 0
        m.parked = up ? constrain({ x: m.pos.x + m.vx * coast, y: m.pos.y + m.vy * coast }, bounds, opt) : anchor
        if (!up) m.atHome = oldHome
        m.glide = {
          x: up ? (m.parked.x - m.pos.x) / coastSeconds : 0,
          y: up ? (m.parked.y - m.pos.y) / coastSeconds : 0,
        }
        if (!up || up.pointerType === 'touch') m.hover = false
        invalidate()
      },
    })
    press.current = gesture
    gesture.capture(el)
    invalidate()
  }
  function key(event: KeyboardEvent<HTMLButtonElement>) {
    if (motion.pressing) return
    const step = event.shiftKey ? 32 : 4
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
    if (dx || dy) {
      event.preventDefault()
      motion.atHome = false
      motion.parked = constrain({ x: motion.parked.x + dx, y: motion.parked.y + dy }, bounds, settings)
      invalidate()
    }
  }
  return {
    grip,
    draw,
    begin,
    hover,
    key,
    recenter,
    cancel: () => press.current?.cancel(),
    leave: () => {
      motion.hover = false
      invalidate()
    },
  }
}
