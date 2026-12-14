// @vitest-environment happy-dom
import { act, createElement as h } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRestClock, type RestClock } from './restClock'
import { useCarriedMotion } from './useCarriedMotion'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const FRAME_MS = 16
const FRAME_TIMESTAMP_LAG_MS = 4

class FixedQuery extends EventTarget implements MediaQueryList {
  onchange = null
  constructor(readonly matches: boolean, readonly media: string) {
    super()
  }
  addListener() {}
  removeListener() {}
}

function move() {
  const event = new PointerEvent('pointermove', { pointerId: 1 })
  Object.defineProperty(event, 'isTrusted', { value: true })
  window.dispatchEvent(event)
}

let root: Root | null = null
const applied: number[] = []

function Carrier({ clock }: { clock?: RestClock }) {
  useCarriedMotion((tMs) => tMs, (value) => applied.push(value), { clock })
  return null
}

function mount(clock?: RestClock) {
  const container = document.createElement('div')
  root = createRoot(container)
  act(() => root?.render(h(Carrier, { clock })))
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => new FixedQuery(false, query))
  applied.length = 0
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('runs on wall time every frame when no clock is given', () => {
  mount()
  advance(10_000)
  const before = applied.length
  advance(1000)
  expect(applied.length - before).toBeGreaterThanOrEqual(1000 / FRAME_MS - 2)
})

function lagFrameTimestamps() {
  const request = window.requestAnimationFrame.bind(window)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((step) => request((at) => step(at - FRAME_TIMESTAMP_LAG_MS)))
}

it('runs on the clock, lands on the rest pose when frame timestamps lag, requests no frame at rest, and resumes on input', () => {
  lagFrameTimestamps()
  const clock = createRestClock({ restAfter: 5000, fadeOut: 1000 })
  mount(clock)
  advance(1000)
  expect(applied.length).toBeGreaterThanOrEqual(1000 / FRAME_MS - 2)

  advance(6000)
  const atRest = applied.length
  const restValue = applied.at(-1)
  advance(2000)
  expect(applied.length).toBe(atRest)
  expect(restValue).toBeCloseTo(5000 + 500 - (FRAME_MS - FRAME_TIMESTAMP_LAG_MS), 6)

  act(() => move())
  advance(1000)
  expect(applied.length - atRest).toBeGreaterThanOrEqual(1000 / FRAME_MS - 2)
  expect(applied.at(-1)).toBeGreaterThan(restValue ?? Infinity)
})
