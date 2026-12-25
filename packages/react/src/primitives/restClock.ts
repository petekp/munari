// Rest clock — the time a scene's ambient motion runs on, which slows to a
// stop after a pause without input, and the window in which a canvas
// following it draws every frame.
//
// The law: the clock's rate is 1 while someone uses the page. `restAfter` ms
// after the last input it falls to 0 over `fadeOut` ms and holds. Input
// raises it back to 1 over `fadeIn` ms. The rate is piecewise linear, so the
// clock's time is its exact integral, computed when read; nothing advances it
// per frame. A canvas that follows the clock draws every frame from an input
// until the rate has reached 0, and on demand after that (decisions.md #87).
// A clock made with `start: 'rest'` is at rest when its first subscriber
// arrives, so its motion waits for input.
// Under prefers-reduced-motion the rate stays 0 unless the app asks to play,
// and the drawing window still follows input.
//
// A pointer keeps the clock awake while its latest event shows a button held. Its
// press and its release can both go missing. The macOS context menu takes the
// release, and Safari sends none for a press that opens a select's list. A move with
// no button held follows both. Left counted, that press kept a canvas drawing 180
// frames every 3 s after the menu closed, where it now draws 0 (2026-12-25, Safari
// 27.3.1 and Chrome 159). Safari sends no `pointerdown` for the press after a list.
// Reading every move is safe here and not in lostPress.ts, because no click
// depends on it.
//
// The fault it answers: with frameloop "always", Knobs at rest cost 936 to
// 1054 GPU ms/s and Glass 705 to 748 on m2, because their ambient motion
// never stopped. Following this clock took both to 0 (2026-12-03, three
// rounds each, decisions.md #88).
//
// Ownership: this module owns the rate, the input listeners and the rest
// timer. useRestClock owns a canvas's work claim. Each scene owns which of its
// motions read this time and which keep wall time.

import { onPressLost } from '@munari/core'

/** How a rest clock rests. */
export interface RestClockOptions {
  /** Milliseconds without input before ambient motion starts to slow. Default 5000. Infinity never rests. */
  restAfter?: number
  /** Milliseconds the motion takes to slow to a stop. 0 stops on the next frame. Default 1000. */
  fadeOut?: number
  /** Milliseconds the motion takes to resume after input. 0 resumes on the next frame. Default 300. */
  fadeIn?: number
  /** Under prefers-reduced-motion the rate stays 0 unless this is `play`. Default `rest`. */
  reducedMotion?: 'rest' | 'play'
  /** How the clock starts when its first subscriber arrives: `play` runs for `restAfter` ms before resting, `rest` holds at rest until input. Default `play`. */
  start?: 'play' | 'rest'
}

/** A clock for ambient motion that rests after a pause without input. */
export interface RestClock {
  /** Seconds of ambient time at `at` (performance.now() ms, default now). Pass one frame timestamp to every reader that must agree. */
  time(at?: number): number
  /** How fast ambient time runs at `at`: 1 while the page is in use, 0 at rest. */
  rate(at?: number): number
  /** True from an input until the rate has come to rest. A canvas following the clock draws every frame while this holds. */
  active(): boolean
  /** Counts as input while the clock has a subscriber, and does nothing without one. Use it for activity no event reports, such as audio or arriving data. */
  wake(): void
  /** Calls `listener` when `active()` changes after it subscribes; read `active()` for the state it starts in. The clock listens for input while it has a subscriber or a canvas. */
  subscribe(listener: () => void): () => void
}

const DEFAULT_REST_AFTER_MS = 5000
// A slowdown over a second reads as the motion settling rather than cutting
// out; the Knobs trial compared it with a stop (decisions.md #88).
const DEFAULT_FADE_OUT_MS = 1000
// Waking answers the user's own action, so it is quicker than the slowdown.
// 300 ms is unmeasured (decisions.md #88).
const DEFAULT_FADE_IN_MS = 300
// A zero fade becomes a 1 µs ramp, so the integral stays piecewise linear.
const STEP_FADE_MS = 1e-3

const INPUT_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel', 'keydown'] as const
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

interface RatePlan {
  /** Where the current plan starts: its time, ambient seconds, and rate. */
  startMs: number
  startTime: number
  startRate: number
  /** When the rate starts to fall. Infinity while a pointer is pressed. */
  restAtMs: number
  /** Reduced motion holds the rate at 0. */
  held: boolean
}

export function createRestClock(options: RestClockOptions = {}): RestClock {
  const restAfter = options.restAfter ?? DEFAULT_REST_AFTER_MS
  const fadeOut = Math.max(options.fadeOut ?? DEFAULT_FADE_OUT_MS, STEP_FADE_MS)
  const fadeIn = Math.max(options.fadeIn ?? DEFAULT_FADE_IN_MS, STEP_FADE_MS)
  const playUnderReducedMotion = options.reducedMotion === 'play'
  const startsAtRest = options.start === 'rest'

  let plan: RatePlan | null = null
  const pressed = new Set<number>()
  const listeners = new Set<() => void>()
  let users = 0
  let wasActive = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopListening: (() => void) | null = null

  const rateOf = (p: RatePlan, at: number) => {
    if (p.held || at < p.startMs) return p.held ? 0 : p.startRate
    const rising = p.startRate + (at - p.startMs) / fadeIn
    const falling = 1 - (at - p.restAtMs) / fadeOut
    return Math.max(0, Math.min(1, rising, falling))
  }

  // The rate is linear between these instants, so the trapezoid rule over
  // them is the exact integral.
  const timeOf = (p: RatePlan, at: number) => {
    if (p.held || at <= p.startMs) return p.startTime
    const crossing = (1 - p.startRate + p.startMs / fadeIn + p.restAtMs / fadeOut) / (1 / fadeIn + 1 / fadeOut)
    const kinks = [p.startMs + (1 - p.startRate) * fadeIn, p.restAtMs, p.restAtMs + fadeOut, crossing]
      .filter((k) => k > p.startMs && k < at)
      .sort((a, b) => a - b)
    let ms = 0
    let from = p.startMs
    for (const to of [...kinks, at]) {
      ms += ((rateOf(p, from) + rateOf(p, to)) / 2) * (to - from)
      from = to
    }
    return p.startTime + ms / 1000
  }

  const restsAt = (p: RatePlan) => p.restAtMs + fadeOut

  const notify = () => {
    const isActive = clock.active()
    if (isActive === wasActive) return
    wasActive = isActive
    for (const listener of listeners) listener()
  }

  // The timer fires once, when the rate reaches 0. A clock already at rest
  // has nothing to time.
  const armTimer = () => {
    if (timer !== null || !plan) return
    const untilRest = restsAt(plan) - performance.now()
    if (!Number.isFinite(untilRest) || untilRest <= 0) return
    timer = setTimeout(() => {
      timer = null
      armTimer()
      notify()
    }, untilRest)
  }

  const replan = (now: number, rate: number, held: boolean) => {
    plan = {
      startMs: now,
      startTime: plan ? timeOf(plan, now) : 0,
      startRate: rate,
      restAtMs: pressed.size > 0 ? Infinity : now + restAfter,
      held,
    }
    armTimer()
    notify()
  }

  // A plan already at rest, so its rate is 0 until the next input.
  const settle = (now: number, held: boolean) => {
    plan = { startMs: now, startTime: plan ? timeOf(plan, now) : 0, startRate: 0, restAtMs: -Infinity, held }
    notify()
  }

  // A reduced-motion change is not input, so the rest stays where it was.
  const hold = (now: number, held: boolean) => {
    if (!plan) return
    plan = { startMs: now, startTime: timeOf(plan, now), startRate: rateOf(plan, now), restAtMs: plan.restAtMs, held }
    armTimer()
    notify()
  }

  // Input counts only while the clock listens, so a wake() after the last
  // subscriber leaves arms no timer. The plan stays, and the next listen()
  // continues ambient time from it.
  const input = (now: number) => {
    if (!plan || users === 0) return
    replan(now, rateOf(plan, now), plan.held)
  }

  const onInput = (event: Event) => {
    if (!event.isTrusted) return
    if (event instanceof PointerEvent) {
      // Firefox shows a button held on a touch's pointercancel.
      const isHeld = event.buttons !== 0 && event.type !== 'pointercancel'
      if (isHeld) pressed.add(event.pointerId)
      else pressed.delete(event.pointerId)
    }
    input(performance.now())
  }

  const onLost = () => {
    if (pressed.size === 0) return
    pressed.clear()
    input(performance.now())
  }

  const listen = () => {
    const reduced = window.matchMedia(REDUCED_MOTION_QUERY)
    const onReducedChange = () => hold(performance.now(), reduced.matches && !playUnderReducedMotion)
    const now = performance.now()
    const held = reduced.matches && !playUnderReducedMotion
    if (startsAtRest) settle(now, held)
    else replan(now, plan ? rateOf(plan, now) : 1, held)
    for (const type of INPUT_EVENTS) window.addEventListener(type, onInput, { capture: true, passive: true })
    const stopLost = onPressLost(onLost)
    reduced.addEventListener('change', onReducedChange)
    return () => {
      for (const type of INPUT_EVENTS) window.removeEventListener(type, onInput, { capture: true })
      stopLost()
      reduced.removeEventListener('change', onReducedChange)
      if (timer !== null) clearTimeout(timer)
      timer = null
      pressed.clear()
    }
  }

  const holdListening = () => {
    users += 1
    if (users === 1) stopListening = listen()
    let live = true
    return () => {
      if (!live) return
      live = false
      users -= 1
      if (users > 0) return
      stopListening?.()
      stopListening = null
    }
  }

  const clock: RestClock = {
    time: (at = performance.now()) => (plan ? timeOf(plan, at) : 0),
    rate: (at = performance.now()) => (plan ? rateOf(plan, at) : 0),
    active: () => plan !== null && performance.now() < restsAt(plan),
    wake: () => input(performance.now()),
    subscribe(listener) {
      const release = holdListening()
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        release()
      }
    },
  }
  return clock
}
