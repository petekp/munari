// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRestClock } from './restClock'

function trusted<E extends Event>(event: E): E {
  Object.defineProperty(event, 'isTrusted', { value: true })
  return event
}

const move = () => window.dispatchEvent(trusted(new PointerEvent('pointermove', { pointerId: 1 })))
const press = () => window.dispatchEvent(trusted(new PointerEvent('pointerdown', { pointerId: 1 })))
const lift = () => window.dispatchEvent(trusted(new PointerEvent('pointerup', { pointerId: 1 })))

class FixedQuery extends EventTarget implements MediaQueryList {
  onchange = null
  constructor(readonly matches: boolean, readonly media: string) {
    super()
  }
  addListener() {}
  removeListener() {}
}

function reducedMotion(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => new FixedQuery(matches, query))
}

describe('a rest clock', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    reducedMotion(false)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('stays at time 0 until something subscribes', () => {
    const clock = createRestClock()
    vi.advanceTimersByTime(2000)
    expect(clock.time()).toBe(0)
    expect(clock.active()).toBe(false)
  })

  it('runs at real speed, then slows to a stop that is the integral of a linear fade', () => {
    const clock = createRestClock({ restAfter: 5000, fadeOut: 1000 })
    const stop = clock.subscribe(() => {})
    vi.advanceTimersByTime(5000)
    expect(clock.time()).toBeCloseTo(5, 6)
    vi.advanceTimersByTime(500)
    expect(clock.rate()).toBeCloseTo(0.5, 6)
    vi.advanceTimersByTime(4500)
    expect(clock.rate()).toBe(0)
    expect(clock.time()).toBeCloseTo(5.5, 6)
    stop()
  })

  it('reports active until the rate reaches 0, then tells its subscribers once and keeps no timer', () => {
    const clock = createRestClock({ restAfter: 5000, fadeOut: 1000 })
    const seen: boolean[] = []
    const stop = clock.subscribe(() => seen.push(clock.active()))
    expect(seen).toEqual([])
    vi.advanceTimersByTime(5999)
    expect(clock.active()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(clock.active()).toBe(false)
    expect(seen).toEqual([false])
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(600_000)
    expect(seen).toEqual([false])
    expect(vi.getTimerCount()).toBe(0)
    move()
    expect(clock.active()).toBe(true)
    expect(seen).toEqual([false, true])
    stop()
  })

  it('resumes from rest over fadeIn without a jump in time', () => {
    const clock = createRestClock({ restAfter: 1000, fadeOut: 0, fadeIn: 400 })
    const stop = clock.subscribe(() => {})
    vi.advanceTimersByTime(3000)
    const rested = clock.time()
    expect(rested).toBeCloseTo(1, 5)
    move()
    expect(clock.time()).toBeCloseTo(rested, 6)
    vi.advanceTimersByTime(200)
    expect(clock.rate()).toBeCloseTo(0.5, 6)
    vi.advanceTimersByTime(200)
    expect(clock.time()).toBeCloseTo(rested + 0.2, 6)
    stop()
  })

  it('never rests while a pointer is held down, and rests restAfter after it lifts', () => {
    const clock = createRestClock({ restAfter: 1000, fadeOut: 0 })
    const stop = clock.subscribe(() => {})
    press()
    vi.advanceTimersByTime(10_000)
    expect(clock.active()).toBe(true)
    expect(clock.rate()).toBe(1)
    lift()
    vi.advanceTimersByTime(1001)
    expect(clock.active()).toBe(false)
    stop()
  })

  it('ignores synthetic input', () => {
    const clock = createRestClock({ restAfter: 1000, fadeOut: 0 })
    const stop = clock.subscribe(() => {})
    vi.advanceTimersByTime(2000)
    window.dispatchEvent(new PointerEvent('pointermove'))
    expect(clock.active()).toBe(false)
    stop()
  })

  it('holds the rate at 0 under reduced motion, while input still opens the drawing window', () => {
    vi.restoreAllMocks()
    reducedMotion(true)
    const clock = createRestClock({ restAfter: 1000, fadeOut: 0 })
    const stop = clock.subscribe(() => {})
    vi.advanceTimersByTime(500)
    expect(clock.time()).toBe(0)
    expect(clock.active()).toBe(true)
    vi.advanceTimersByTime(600)
    expect(clock.active()).toBe(false)
    move()
    expect(clock.active()).toBe(true)
    expect(clock.rate()).toBe(0)
    stop()
  })

  it('plays under reduced motion when asked to', () => {
    vi.restoreAllMocks()
    reducedMotion(true)
    const clock = createRestClock({ reducedMotion: 'play' })
    const stop = clock.subscribe(() => {})
    vi.advanceTimersByTime(1000)
    expect(clock.time()).toBeCloseTo(1, 6)
    stop()
  })

  it('starts at rest when asked to, and wakes over fadeIn on the first input', () => {
    const clock = createRestClock({ start: 'rest', restAfter: 1000, fadeIn: 400 })
    const seen: boolean[] = []
    const stop = clock.subscribe(() => seen.push(clock.active()))
    expect(clock.active()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(2000)
    expect(clock.time()).toBe(0)
    move()
    expect(seen).toEqual([true])
    vi.advanceTimersByTime(200)
    expect(clock.rate()).toBeCloseTo(0.5, 6)
    stop()
  })

  it('starts at rest again when a subscriber returns, without a jump in time', () => {
    const clock = createRestClock({ start: 'rest', restAfter: 1000, fadeOut: 0, fadeIn: 0 })
    const stop = clock.subscribe(() => {})
    move()
    vi.advanceTimersByTime(500)
    const reached = clock.time()
    stop()
    const again = clock.subscribe(() => {})
    expect(clock.active()).toBe(false)
    vi.advanceTimersByTime(2000)
    expect(clock.time()).toBeCloseTo(reached, 6)
    again()
  })

  it('stays at rest when the reduced motion preference changes', () => {
    vi.restoreAllMocks()
    const query = new FixedQuery(false, '')
    vi.spyOn(window, 'matchMedia').mockReturnValue(query)
    const clock = createRestClock({ start: 'rest' })
    const stop = clock.subscribe(() => {})
    Object.defineProperty(query, 'matches', { value: true })
    query.dispatchEvent(new Event('change'))
    Object.defineProperty(query, 'matches', { value: false })
    query.dispatchEvent(new Event('change'))
    expect(clock.active()).toBe(false)
    expect(clock.rate()).toBe(0)
    stop()
  })

  it('stops listening when its last subscriber leaves', () => {
    const clock = createRestClock({ restAfter: 1000, fadeOut: 0 })
    const stop = clock.subscribe(() => {})
    stop()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(2000)
    move()
    expect(clock.active()).toBe(false)
  })

  it('stays asleep on wake() after its last subscriber leaves, and resumes from the time it rested at', () => {
    const clock = createRestClock({ restAfter: 1000, fadeOut: 0 })
    const stop = clock.subscribe(() => {})
    vi.advanceTimersByTime(2000)
    const rested = clock.time()
    stop()
    clock.wake()
    expect(vi.getTimerCount()).toBe(0)
    expect(clock.active()).toBe(false)
    vi.advanceTimersByTime(2000)
    const again = clock.subscribe(() => {})
    expect(clock.time()).toBeCloseTo(rested, 6)
    again()
  })
})
