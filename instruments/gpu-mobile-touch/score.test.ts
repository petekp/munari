import { expect, it } from 'vitest'
import { maximumReverseExcursion, summarizeTouch, type ScrollImage } from './score'

const reference = [
  { row: 0, y: 40, phase: 1, full: true },
  { row: 1, y: 192, phase: 1, full: true },
]
const image = (t: number, cards: ScrollImage['cards'], pageFrame = t / 40 + 1) => ({
  t, pageFrame, value: { reference, cards, feedback: null },
})

it('catches mid-swipe reversal from the reached extreme despite progress at the end', () => {
  expect(maximumReverseExcursion([0, 160, 60, 220], 1)).toBe(100)
  expect(maximumReverseExcursion([0, 160, 120, 60, 220], 1)).toBe(100)
  expect(maximumReverseExcursion([220, 60, 160, 0], -1)).toBe(100)
  expect(maximumReverseExcursion([0, 52, 51.5, 220], 1)).toBe(0.5)
})

it('reports a blank GPU frame among aligned images and does not turn absent observations into alignment', () => {
  const result = summarizeTouch([image(0, reference), image(40, []), { t: 80, pageFrame: 3, value: null }, image(120, reference)])
  expect(result.readable).toBe(3)
  expect(result.missing).toEqual([{ pageFrame: 2, rows: [0, 1] }])
})

it('reports displacement and measures persistent stale pictures only across observed nearby images', () => {
  const old = reference.map(stripe => ({ ...stripe, y: stripe.y + 8, phase: 0 }))
  const result = summarizeTouch([image(0, reference), image(40, old), image(80, old), image(120, reference), image(160, old), image(400, old)])
  expect(result.maxDriftPx).toBe(8)
  expect(result.maxStaleObservedMs).toBe(40)
  expect(result.phaseMismatches).toBe(8)
  expect(result.pageGaps).toBe(5)
})

it('keeps scene evidence separate from native and unknown cards when images are mixed', () => {
  const scene = reference.map(stripe => ({ ...stripe, presenter: 'scene' as const }))
  const native = reference.map(stripe => ({ ...stripe, presenter: 'native' as const }))
  const result = summarizeTouch([image(0, scene), image(40, native), image(80, reference)])
  expect(result.presenterPairs).toEqual({ scene: 2, native: 2, unknown: 2 })
})
