// Moving ink — the box of content a running animation translates at a
// constant speed, and that content's velocity.
//
// Content that a running animation translates at a constant speed, linear in
// its timing and in each keyframe, can land a little off the pose the page
// showed. The library pauses and rewinds motion by document.timeline
// readings, which Chrome coarsens to 0.1 ms, so the pose can be off by the
// speed times 0.1 ms. gate:handoff-fidelity accepts the levels that offset can
// make on the content's ink box (decisions.md #101), swept one 60 Hz frame of
// travel each way along the motion, because the page frame compared can show
// the pose one frame from the one read at the change. On fixture/*/motion, a
// bar sliding at 205 CSS px/s, 8 of 32 handoffs failed by one or two levels on
// its two edge columns (2026-12-07, m2, Chrome 159). Content with any other
// animation, an eased one, a rotation or scale, or a translation in percent,
// gets no exception.
//
//
// Ownership: this module measures; pageInk.ts measures each element's ink
// reach, which the box grows by. holdMarker.ts records the boxes at each page
// frame and hold change, compareFrames.mjs applies the exception, and
// runOn.ts reads the velocity. installMovingInk runs in the page after
// installPageInk: it is serialized and reads no module scope.

import type { HoldRect } from './holdMarker.ts'

/** Content a linear translation moves: its ink box swept by one frame's travel, and its speed in CSS px per ms. */
export interface MovingBox extends HoldRect {
  readonly speed: number
  /**
   * Its velocity in CSS px per ms, signed along x and y, while every animation
   * moving it runs forwards along one straight line at one speed; otherwise null.
   */
  readonly velocity: readonly [number, number] | null
  /** How long it keeps that velocity before an animation moving it ends its iteration, in ms. */
  readonly steadyMs: number
}

export interface MovingInk {
  /** Content a running linear translation moves; content moved out of its holder keeps the box it had there. */
  readonly moving: (inHolderOf: (element: Element) => boolean) => MovingBox[]
}

declare global {
  interface Window {
    __handoffMovingInk?: MovingInk
  }
}

export function installMovingInk(): void {
  if (Object.hasOwn(window, '__handoffMovingInk')) return
  const pageInk = window.__handoffPageInk
  if (!pageInk) throw new Error('installPageInk must run in the page before installMovingInk')
  const { inkReach } = pageInk
  // One frame at 60 Hz, the rate the recorders capture at.
  const FRAME_MS = 1000 / 60
  const translationOf = (keyframe: ComputedKeyframe): readonly [number, number] | null => {
    const text = (value: ComputedKeyframe[string]) => (value === undefined || value === null ? null : String(value))
    const [transform, translate] = [text(keyframe.transform), text(keyframe.translate)]
    const css = transform ?? (translate === null || translate === 'none' ? translate : `translate(${translate.trim().split(/\s+/).slice(0, 2).join(',')})`)
    if (css === null) return null
    try {
      const matrix = new DOMMatrix(css)
      return matrix.is2D && matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1 ? [matrix.e, matrix.f] : null
    } catch {
      return null
    }
  }
  // The fastest the animation moves its target along x and y, in CSS px per
  // ms, and its one signed velocity when every keyframe interval moves the
  // target at the same velocity.
  const velocityOf = (animation: Animation): { readonly fastest: readonly [number, number]; readonly signed: readonly [number, number] | null } | null => {
    const effect = animation.effect
    if (!(effect instanceof KeyframeEffect) || effect.getTiming().easing !== 'linear') return null
    const duration = Number(effect.getComputedTiming().duration)
    const keyframes = effect.getKeyframes()
    if (!(duration > 0) || keyframes.length < 2) return null
    let vx = 0
    let vy = 0
    const velocities: (readonly [number, number])[] = []
    for (const [index, to] of keyframes.entries()) {
      const from = keyframes[index - 1]
      if (!from) continue
      const [a, b] = [translationOf(from), translationOf(to)]
      if (!a || !b || from.easing !== 'linear') return null
      const span = (to.computedOffset - from.computedOffset) * duration
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
      if (span <= 0 && (dx !== 0 || dy !== 0)) return null
      if (span <= 0) continue
      ;[vx, vy] = [Math.max(vx, Math.abs(dx) / span), Math.max(vy, Math.abs(dy) / span)]
      velocities.push([dx / span, dy / span])
    }
    const [first] = velocities
    const signed = first && velocities.every(([x, y]) => Math.abs(x - first[0]) < 1e-9 && Math.abs(y - first[1]) < 1e-9) ? first : null
    const rate = animation.playbackRate
    const forwards = rate > 0 && effect.getTiming().direction === 'normal'
    return { fastest: [vx * Math.abs(rate), vy * Math.abs(rate)], signed: forwards && signed ? [signed[0] * rate, signed[1] * rate] : null }
  }
  // How long until the animation ends its current iteration, in ms.
  const iterationLeftMs = (animation: Animation): number => {
    const timing = animation.effect?.getComputedTiming()
    const duration = Number(timing?.duration)
    const progress = timing?.progress
    if (!(duration > 0) || progress === null || progress === undefined) return 0
    return ((1 - progress) * duration) / Math.abs(animation.playbackRate)
  }
  const movingBox = (target: Element, animations: readonly Animation[]): MovingBox | null => {
    let [vx, vy] = [0, 0]
    let velocity: readonly [number, number] | null = [0, 0]
    let steadyMs = Infinity
    for (const animation of animations) {
      const own = velocityOf(animation)
      if (!own) return null
      ;[vx, vy] = [vx + own.fastest[0], vy + own.fastest[1]]
      if (own.fastest[0] > 0 || own.fastest[1] > 0) steadyMs = Math.min(steadyMs, iterationLeftMs(animation))
      velocity = velocity && own.signed ? [velocity[0] + own.signed[0], velocity[1] + own.signed[1]] : null
    }
    const rect = target.getBoundingClientRect()
    let box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    for (const element of [target, ...target.querySelectorAll('*')]) {
      const own = element.getBoundingClientRect()
      const reach = inkReach(element)
      box = { left: Math.min(box.left, own.left - reach), top: Math.min(box.top, own.top - reach),
        right: Math.max(box.right, own.right + reach), bottom: Math.max(box.bottom, own.bottom + reach) }
    }
    const [sweepX, sweepY] = [vx * FRAME_MS, vy * FRAME_MS]
    const speed = Math.hypot(vx, vy)
    return speed > 0 ? { left: box.left - sweepX, top: box.top - sweepY, right: box.right + sweepX, bottom: box.bottom + sweepY, speed, velocity, steadyMs } : null
  }
  const lastMoving = new WeakMap<Element, MovingBox | null>()
  const moving = (inHolderOf: (element: Element) => boolean): MovingBox[] => {
    const byTarget = new Map<Element, Animation[]>()
    // Absent under happy-dom, where holdMarker.test.ts runs.
    if (!('getAnimations' in document)) return []
    for (const animation of document.getAnimations()) {
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null
      if (target && /running|paused/.test(animation.playState)) byTarget.set(target, [...(byTarget.get(target) ?? []), animation])
    }
    return [...byTarget].flatMap(([target, animations]) => {
      if (inHolderOf(target)) lastMoving.set(target, movingBox(target, animations))
      const box = lastMoving.get(target)
      return box ? [box] : []
    })
  }
  const ink: MovingInk = { moving }
  Object.defineProperty(window, '__handoffMovingInk', { value: ink, configurable: true })
}
