// @vitest-environment happy-dom
// Proximity tracker contract — two-band margin sizing, 0x0 safety, inner wake,
// hysteresis deadband retention, outer eviction, and observer cleanup.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { nativeCapture } from './gpuTestDoubles'
import { isElementNearViewport, resolveProximityMargins } from './overscan'
import { createProximityTracker } from './proximity'

afterEach(() => {
  setCaptureEngine(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function box(top: number, bottom: number, left = 0, right = 200): DOMRect {
  const width = Math.max(0, right - left)
  const height = Math.max(0, bottom - top)
  return {
    x: left,
    y: top,
    width,
    height,
    top,
    right,
    bottom,
    left,
    toJSON: () => ({}),
  }
}

describe('resolveProximityMargins', () => {
  it('derives wake and keep hysteresis margins from overscan and disables on negative overscan', () => {
    expect(resolveProximityMargins(320)).toEqual({ enabled: true, wake: 640, keep: 960 })
    expect(resolveProximityMargins(500)).toEqual({ enabled: true, wake: 1000, keep: 1500 })
    expect(resolveProximityMargins(-1)).toEqual({ enabled: false, wake: 0, keep: 0 })
  })
})

describe('isElementNearViewport', () => {
  it('treats 0x0 elements as resident and bounds laid-out boxes by margin', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })

    const zero = document.createElement('div')
    zero.getBoundingClientRect = () => box(0, 0, 0, 0)
    expect(isElementNearViewport(zero, 640)).toBe(true)

    const nearBottom = document.createElement('div')
    nearBottom.getBoundingClientRect = () => box(1400, 1650)
    expect(isElementNearViewport(nearBottom, 640)).toBe(true)

    const farBelow = document.createElement('div')
    farBelow.getBoundingClientRect = () => box(1500, 1750)
    expect(isElementNearViewport(farBelow, 640)).toBe(false)
  })
})

interface FakeObserverRecord {
  readonly rootMargin: string
  readonly callback: IntersectionObserverCallback
  readonly observed: Set<Element>
  readonly disconnected: { value: boolean }
}

function stubObservers(): FakeObserverRecord[] {
  const created: FakeObserverRecord[] = []
  class FakeIntersectionObserver {
    readonly root = null
    readonly rootMargin: string
    readonly thresholds = [0]
    private readonly rec: FakeObserverRecord

    constructor(cb: IntersectionObserverCallback, opts?: IntersectionObserverInit) {
      this.rootMargin = opts?.rootMargin ?? '0px'
      this.rec = { rootMargin: this.rootMargin, callback: cb, observed: new Set(), disconnected: { value: false } }
      created.push(this.rec)
    }
    observe(el: Element) {
      this.rec.observed.add(el)
    }
    unobserve(el: Element) {
      this.rec.observed.delete(el)
    }
    disconnect() {
      this.rec.disconnected.value = true
      this.rec.observed.clear()
    }
    takeRecords() {
      return []
    }
  }
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
  return created
}

// SAFETY: test stub callback does not read observer properties beyond type signature.
const observer = {} as IntersectionObserver
const makeEntry = (target: Element, isIntersecting: boolean, rect: DOMRect) =>
  // SAFETY: only the fields read by `createProximityTracker` are populated in this test stub.
  ({ target, isIntersecting, rootBounds: box(0, 800), boundingClientRect: rect }) as IntersectionObserverEntry

describe('createProximityTracker', () => {
  it('keeps a Surface awake past the band for an engine that draws on the main thread, until its content changes there', () => {
    setCaptureEngine({ ...nativeCapture, name: 'snapdom', native: false })
    const created = stubObservers()
    const onReturn = vi.fn()
    const el = document.createElement('div')
    let rect = box(100, 350)
    el.getBoundingClientRect = () => rect
    const tracker = createProximityTracker(320, onReturn)
    const [wakeIo, keepIo] = created
    if (!wakeIo || !keepIo) throw new Error('the tracker made no observers')
    const seen: boolean[] = []
    tracker.observe(el, (near) => seen.push(near), true)

    const leave = () => {
      rect = box(1900, 2150)
      keepIo.callback([makeEntry(el, false, rect)], observer)
    }
    const enter = () => {
      rect = box(1300, 1550)
      wakeIo.callback([makeEntry(el, true, rect)], observer)
      keepIo.callback([makeEntry(el, true, rect)], observer)
    }
    leave()
    expect(seen).toEqual([true])
    enter()
    expect(onReturn).toHaveBeenCalledTimes(1)
    tracker.sleep(el)
    expect(seen).toEqual([true])

    leave()
    tracker.sleep(el)
    expect(seen).toEqual([true, false])
    enter()
    leave()
    expect(seen).toEqual([true, false, true])
    tracker.dispose()
  })

  it('wakes at 640px, holds through the 640..960px deadband, evicts past 960px, and ignores 0x0 entries', () => {
    const created = stubObservers()

    const farEl = document.createElement('div')
    farEl.getBoundingClientRect = () => box(2200, 2450)

    const tracker = createProximityTracker(320)
    expect(created).toHaveLength(2)
    expect(created[0]!.rootMargin).toBe('640px 640px 640px 640px')
    expect(created[1]!.rootMargin).toBe('960px 960px 960px 960px')

    const seen: boolean[] = []
    const unsub = tracker.observe(farEl, (near) => seen.push(near))
    expect(seen).toEqual([false])

    const [wakeIo, keepIo] = created

    // 0x0 entry is ignored cleanly.
    wakeIo!.callback([makeEntry(farEl, true, box(0, 0, 0, 0))], observer)
    expect(seen).toEqual([false])

    // Entering inner 640px wake band promotes to resident.
    wakeIo!.callback([makeEntry(farEl, true, box(1300, 1550))], observer)
    expect(seen).toEqual([false, true])

    // Exiting inner band without leaving outer 960px band stays resident (deadband hysteresis).
    wakeIo!.callback([makeEntry(farEl, false, box(1600, 1850))], observer)
    expect(seen).toEqual([false, true])

    // Exiting outer 960px band hibernates.
    keepIo!.callback([makeEntry(farEl, false, box(1900, 2150))], observer)
    expect(seen).toEqual([false, true, false])

    unsub()
    expect(wakeIo!.observed.has(farEl)).toBe(false)
    expect(keepIo!.observed.has(farEl)).toBe(false)
    tracker.dispose()
    expect(wakeIo!.disconnected.value).toBe(true)
    expect(keepIo!.disconnected.value).toBe(true)
  })
})
