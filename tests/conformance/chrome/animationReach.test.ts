// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { measureSurfaceChrome, type SurfaceChrome } from '@munari/core'

const shadow = (x: number) => `rgb(0, 0, 0) ${x}px 0px 0px 0px`
const frames = (...stops: [offset: number, x: number, easing?: string][]): Keyframe[] =>
  stops.map(([offset, x, easing = 'linear']) => ({ offset, easing, boxShadow: shadow(x) }))

interface Running {
  animation: Animation
  finish: () => void
}

interface RunOptions {
  easing?: string
  activeDuration?: number
  pseudoElement?: string | null
}

function run(el: HTMLElement, keyframes: Keyframe[], { easing = 'linear', activeDuration = 300, pseudoElement = null }: RunOptions = {}): Running {
  const effect = new KeyframeEffect(el, keyframes, { duration: 300, easing })
  Object.defineProperty(effect, 'pseudoElement', { value: pseudoElement })
  Object.defineProperty(effect, 'getComputedTiming', { value: () => ({ activeDuration, delay: 0, easing }) })
  const animation = new Animation(effect, document.timeline)
  let playState = 'running'
  Object.defineProperties(animation, {
    playState: { get: () => playState },
    pending: { value: false },
    currentTime: { value: 100, writable: true, configurable: true },
    startTime: { value: 0, writable: true, configurable: true },
  })
  el.getAnimations = () => [animation]
  return { animation, finish: () => { playState = 'finished' } }
}

function card(): HTMLElement {
  const el = document.createElement('div')
  el.style.boxShadow = shadow(8)
  document.body.appendChild(el)
  return el
}

const grownTo = (outset: number): SurfaceChrome => ({ ...measureSurfaceChrome(card()), outset })

afterEach(() => {
  document.body.replaceChildren()
  document.body.getAnimations = () => []
})

const overshoot = { easing: 'cubic-bezier(0.3, 1.8, 0.6, 1)' }

async function freshMeasure(): Promise<typeof measureSurfaceChrome> {
  vi.resetModules()
  const core = await import('@munari/core')
  return core.measureSurfaceChrome
}

describe('measureSurfaceChrome before the animation reach loads', () => {
  it('covers the keyframes alone, then the overshoot once the reach has loaded', async () => {
    const measure = await freshMeasure()
    const el = card()
    run(el, frames([0, 8], [1, 120]), overshoot)
    expect(measure(el).outset).toBe(120)
    await vi.dynamicImportSettled()
    expect(measure(el).outset).toBeCloseTo(139.842, 2)
  })

  it('loads the reach for a card without ink while an ancestor animates', async () => {
    const measure = await freshMeasure()
    const el = document.createElement('div')
    document.body.appendChild(el)
    run(document.body, [{ offset: 0, opacity: 0 }, { offset: 1, opacity: 1 }])
    expect(measure(el).outset).toBe(0)
    await vi.dynamicImportSettled()
    el.style.boxShadow = shadow(8)
    run(el, frames([0, 8], [1, 120]), overshoot)
    expect(measure(el).outset).toBeCloseTo(139.842, 2)
  })
})

describe('measureSurfaceChrome over running animations', () => {
  beforeAll(async () => {
    measureSurfaceChrome(card())
    await vi.dynamicImportSettled()
  })

  it('covers the overshoot of a transition easing past its last keyframe', () => {
    const el = card()
    run(el, frames([0, 8], [1, 120]), overshoot)
    expect(measureSurfaceChrome(el).outset).toBeCloseTo(139.842, 2)
  })

  it('covers the peak of a linear() spring', () => {
    const el = card()
    run(el, frames([0, 8], [1, 120]), { easing: 'linear(0, 1.2 50%, 0.9 75%, 1)' })
    expect(measureSurfaceChrome(el).outset).toBeCloseTo(142.4, 2)
  })

  it('covers the overshoot of a keyframe easing inside an animation', () => {
    const el = card()
    run(el, frames([0, 8, 'cubic-bezier(0.3, 1.8, 0.6, 1)'], [1, 120]))
    expect(measureSurfaceChrome(el).outset).toBeCloseTo(139.842, 2)
  })

  it('extrapolates an effect overshoot over the width of the last keyframe segment', () => {
    const el = card()
    run(el, frames([0, 0], [0.9, 100], [1, 110]), { easing: 'linear(0, 1.2 50%, 1)' })
    expect(measureSurfaceChrome(el).outset).toBeCloseTo(130, 6)
  })

  it('keeps the previous outset while a reversed transition still moves the shadow, and lets it go once the transition ends', () => {
    const previous = grownTo(120)
    const el = card()
    const reversed = run(el, frames([0, 64], [1, 8]))
    expect(measureSurfaceChrome(el, previous).outset).toBe(120)
    reversed.finish()
    expect(measureSurfaceChrome(el, previous).outset).toBe(8)
  })

  it('holds no outset for an infinite animation, whose reach covers its whole cycle', () => {
    const previous = grownTo(120)
    const el = card()
    run(el, frames([0, 8], [1, 12]), { activeDuration: Infinity })
    expect(measureSurfaceChrome(el, previous).outset).toBe(12)
  })

  it('ignores an animation of a ::before, as the static chrome does', () => {
    const el = card()
    run(el, frames([0, 8], [1, 120]), { pseudoElement: '::before' })
    expect(measureSurfaceChrome(el).outset).toBe(8)
  })

  it('samples a transition of a custom property on the card at its ends and puts its start time back', () => {
    const el = card()
    const { animation } = run(el, [{ offset: 0, '--lift': '0' }, { offset: 1, '--lift': '1' }])
    let current = 100
    const paint = () => { el.style.boxShadow = shadow(8 + 112 * (current / 300)) }
    Object.defineProperties(animation, {
      transitionProperty: { value: '--lift' },
      currentTime: { get: () => current, set: (time: number) => { current = time; paint() } },
      startTime: { get: () => 1000, set: (start: number) => { current = 1100 - start; paint() } },
    })
    paint()
    expect(measureSurfaceChrome(el).outset).toBeCloseTo(120, 2)
    expect(current).toBe(100)
  })
})
