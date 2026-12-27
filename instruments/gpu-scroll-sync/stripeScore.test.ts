import { expect, it } from 'vitest'
import { cardSteps, createStripeLagScorer, verifyStripeFrames } from './stripeScore.ts'

const viewport = { width: 1280, height: 800, edgeAllowance: 3 }
const centers = [104, 280, 456, 632]
const scorer = createStripeLagScorer(null, viewport)

function frame(index: number, reference: readonly number[], gpu: readonly number[]) {
  return {
    index,
    pageFrame: index + 1,
    t: index * 16,
    value: scorer.inspect({
      width: viewport.width,
      height: viewport.height,
      ctx: {
        getImageData(x, _y, width, height) {
          const data = new Uint8ClampedArray(width * height * 4)
          const stripes = x < 200 ? reference : gpu
          for (const center of stripes) {
            for (let y = Math.max(0, center - 12); y < Math.min(height, center + 12); y++) {
              for (let col = 0; col < width; col++) {
                data.set([255, 42, 109, 255], (y * width + col) * 4)
              }
            }
          }
          return { data }
        },
      },
    }),
  }
}

function recording(reference: readonly number[], gpu: readonly number[]) {
  return Array.from({ length: 7 }, (_, index) =>
    index === 3 ? frame(index, reference, gpu) : frame(index, centers, centers),
  )
}

it.each(['window', 'nested'])('rejects a missing stripe in a single %s image among good images', (mode) => {
  expect(verifyStripeFrames(recording(centers, centers), mode, 3).frames).toBe(7)
  expect(() => verifyStripeFrames(recording(centers, []), mode, 3))
    .toThrow('image 3 (page frame 4): missing GPU stripes, matched 0 of 4')
  expect(() => verifyStripeFrames(recording(centers, centers.slice(1)), mode, 3))
    .toThrow('image 3 (page frame 4): missing GPU stripes, matched 3 of 4')
})

it('requires a readable native reference and checks lag even when every stripe is present', () => {
  expect(() => verifyStripeFrames(recording([], []), 'nested', 3))
    .toThrow('expected at least 3 visible native reference stripes, found 0')
  expect(() => verifyStripeFrames(recording(centers, [104, 280, 462, 632]), 'nested', 3))
    .toThrow('image 3 (page frame 4): lag 6px exceeded 3px')
})

it('scores a stripe clipped by the edge margin and ignores a smaller native sliver', () => {
  const reference = [22, 198, 374, 550, 726]
  const shifted = reference.map(y => y - 3)
  const result = verifyStripeFrames(recording(reference, shifted), 'window', 3)
  expect(result.frames).toBe(7)
  expect(result.maxLagPx).toBe(3)
  expect(() => verifyStripeFrames(recording(reference, shifted.slice(1)), 'window', 3))
    .toThrow('missing GPU stripes, matched 4 of 5')

  const withSliver = [21, 197, 373, 549, 725]
  expect(verifyStripeFrames(recording(withSliver, withSliver.slice(1)), 'window', 3).frames).toBe(7)
})

const scrollOf = (offsetAt: (scrollY: number, y: number) => number) =>
  [0, 10, 20, 30].map((scrollY) => {
    const native = centers.map((y) => y - scrollY)
    return { scrollY, offsets: native.map((y) => ({ y, offset: offsetAt(scrollY, y) })) }
  })

it('measures a card that jumps against the stripe beside it between two pictures', () => {
  expect(cardSteps(scrollOf((_, y) => (y - 400) / 25), 800)).toEqual({ compared: 12, largest: 0.4, median: 0.4 })
  expect(cardSteps(scrollOf((scrollY, y) => (y - 400) / 25 + (scrollY >= 20 ? 6 : 0)), 800).largest).toBe(5.6)
})

it('compares a card with itself while rows leave the window', () => {
  const pictures = [0, 60].map((scrollY) => ({ scrollY, offsets: centers.map((y) => y - scrollY).filter((y) => y > 12).map((y, i) => ({ y, offset: scrollY === 0 ? i : i + 0.5 })) }))
  expect(cardSteps(pictures, 800)).toEqual({ compared: 3, largest: 0.5, median: 0.5 })
})

it('refuses pictures that show too few cards to compare', () => {
  expect(() => cardSteps([{ scrollY: 0, offsets: [{ y: 104, offset: 0 }] }, { scrollY: 10, offsets: [{ y: 94, offset: 0 }] }], 800))
    .toThrow('the picture at 10 px compares 1 cards with the one before, under 2')
  expect(() => cardSteps([], 800)).toThrow('no two pictures')
})
