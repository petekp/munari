// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { joinResidentAhead, type AheadEntry, type ResidentAhead } from './residentAhead'

const KEEP_PX = 960
const WINDOW = { width: 400, height: 600 }
const LONG_REST_MS = 60_000
const CARDS_HELD = Math.floor((WINDOW.height + 2 * KEEP_PX) / 100)

let scrolled = 0
const joined: ResidentAhead[] = []

beforeEach(() => {
  scrolled = 0
  vi.useFakeTimers()
  Reflect.deleteProperty(globalThis, 'requestIdleCallback')
  vi.stubGlobal('innerWidth', WINDOW.width)
  vi.stubGlobal('innerHeight', WINDOW.height)
})

afterEach(() => {
  for (const ahead of joined.splice(0)) ahead.dispose()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

interface CardSetup {
  readonly count: number
  readonly height: number
  readonly from?: number
  readonly content?: string
  readonly isOutsideBand?: boolean
}

function cards({ count, height, from = 0, content = '', isOutsideBand = false }: CardSetup) {
  const woken: number[] = []
  const entries = new Map<Element, AheadEntry>()
  const list = Array.from({ length: count }, (_, index) => {
    const element = document.createElement('div')
    element.innerHTML = content
    element.getBoundingClientRect = () => new DOMRect(0, from + index * height - scrolled, WINDOW.width, height)
    const entry: AheadEntry = {
      element,
      resident: from + index * height < WINDOW.height,
      isOutsideBand,
      mayStayAhead: () => true,
      setResident(next) {
        if (next && !entry.resident) woken.push(index)
        entry.resident = next
      },
    }
    entries.set(element, entry)
    return entry
  })
  const ahead = joinResidentAhead(entries, KEEP_PX)
  joined.push(ahead)
  return {
    woken,
    ahead,
    awake: () => list.flatMap((entry, index) => (entry.resident ? [index] : [])),
    scrollTo(place: number) {
      scrolled = place
      window.dispatchEvent(new Event('scroll'))
      for (const [index, entry] of list.entries()) {
        const top = from + index * height - scrolled
        if (top < WINDOW.height && top + height > 0) entry.resident = true
      }
    },
  }
}

it('wakes the nearest first while the page rests, up to what the band can hold', () => {
  const page = cards({ count: 60, height: 100 })
  page.ahead.changed()
  vi.advanceTimersByTime(LONG_REST_MS)
  expect(page.awake()).toEqual(Array.from({ length: CARDS_HELD }, (_, index) => index))
  expect(page.woken).toEqual([...page.woken].sort((a, b) => a - b))
  expect(vi.getTimerCount()).toBe(0)
})

it('takes no picture while the page scrolls', () => {
  const page = cards({ count: 60, height: 100 })
  page.ahead.changed()
  for (let step = 0; step < 300; step += 1) {
    page.scrollTo(step % 40)
    vi.advanceTimersByTime(16)
  }
  expect(page.woken).toEqual([])
  vi.advanceTimersByTime(LONG_REST_MS)
  expect(page.woken).not.toEqual([])
})

it('moves what it holds along with the page', () => {
  const page = cards({ count: 100, height: 100 })
  page.ahead.changed()
  vi.advanceTimersByTime(LONG_REST_MS)
  page.scrollTo(5000)
  page.ahead.changed()
  vi.advanceTimersByTime(LONG_REST_MS)
  const awake = page.awake()
  expect(awake.length).toBeLessThanOrEqual(CARDS_HELD)
  expect(awake).toEqual(expect.arrayContaining([45, 50, 55, 60]))
  expect(awake).not.toContain(0)
  expect(vi.getTimerCount()).toBe(0)
})

it('holds one limit for all canvases of a page', () => {
  const pages = [cards({ count: 60, height: 100 }), cards({ count: 60, height: 100 })]
  for (const page of pages) page.ahead.changed()
  vi.advanceTimersByTime(LONG_REST_MS)
  const awake = pages.flatMap((page) => page.awake())
  expect(awake.length).toBeLessThanOrEqual(CARDS_HELD)
  expect(awake.length).toBeGreaterThan(CARDS_HELD - 2)
})

it('wakes past a card that is larger than the limit', () => {
  const page = cards({ count: 1, height: 5000, from: 700 })
  const small = cards({ count: 4, height: 100, from: 800 })
  page.ahead.changed()
  vi.advanceTimersByTime(LONG_REST_MS)
  expect(page.awake()).toEqual([])
  expect(small.awake()).toEqual([0, 1, 2, 3])
})

it('leaves a card asleep that a nested scroller clips away near the window', () => {
  const page = cards({ count: 1, height: 100, from: 700, isOutsideBand: true })
  page.ahead.changed()
  vi.advanceTimersByTime(LONG_REST_MS)
  expect(page.awake()).toEqual([])
})

it('still waits for a scroll to end after one of two canvases is gone', () => {
  const page = cards({ count: 60, height: 100 })
  cards({ count: 1, height: 100 }).ahead.dispose()
  page.ahead.changed()
  for (let step = 0; step < 300; step += 1) {
    page.scrollTo(step % 40)
    vi.advanceTimersByTime(16)
  }
  expect(page.woken).toEqual([])
})

it('puts the farthest to sleep when new cards enter the window', () => {
  const page = cards({ count: 100, height: 100 })
  page.ahead.changed()
  vi.advanceTimersByTime(LONG_REST_MS)
  page.scrollTo(3000)
  page.ahead.changed()
  expect(page.awake()).toHaveLength(CARDS_HELD)
  expect(page.awake()).not.toContain(0)
})

it('puts a card that holds a video to sleep outside the band', () => {
  const page = cards({ count: 40, height: 100, content: '<video></video>' })
  page.ahead.changed()
  vi.advanceTimersByTime(LONG_REST_MS)
  expect(page.woken).toEqual([])
  page.scrollTo(3000)
  page.ahead.changed()
  expect(page.awake()).not.toContain(0)
})
