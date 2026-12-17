import { describe, expect, it } from 'vitest'
import { compareImages, deltaE2000, srgbToLab, type Lab } from './colorDifference.mjs'

const SHARMA_PAIRS: readonly [Lab, Lab, number][] = [
  [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
  [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
  [[50, 0, 0], [50, -1, 2], 2.3669],
  [[50, 2.5, 0], [73, 25, -18], 27.1492],
  [[50, 2.5, 0], [61, -5, 29], 22.8977],
  [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
  [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
]

describe('deltaE2000', () => {
  it.each(SHARMA_PAIRS)('matches Sharma, Wu and Dalal for %j and %j', (first, second, expected) => {
    expect(deltaE2000(first, second)).toBeCloseTo(expected, 4)
    expect(deltaE2000(second, first)).toBeCloseTo(expected, 4)
  })

  it('is zero for one colour', () => {
    expect(deltaE2000([42, 10, -20], [42, 10, -20])).toBe(0)
  })
})

describe('srgbToLab', () => {
  it('maps white, black and pure red to their D65 CIELAB values', () => {
    const [whiteL, whiteA, whiteB] = srgbToLab([255, 255, 255])
    expect(whiteL).toBeCloseTo(100, 2)
    expect(whiteA).toBeCloseTo(0, 2)
    expect(whiteB).toBeCloseTo(0, 2)
    expect(srgbToLab([0, 0, 0])).toEqual([0, 0, 0])
    const [redL, redA, redB] = srgbToLab([255, 0, 0])
    expect(redL).toBeCloseTo(53.24, 1)
    expect(redA).toBeCloseTo(80.09, 1)
    expect(redB).toBeCloseTo(67.2, 1)
  })
})

describe('compareImages', () => {
  it('averages over the selected pixels and reports the largest', () => {
    const a = new Uint8Array([0, 0, 0, 255, 128, 128, 128, 255, 255, 0, 0, 255])
    const b = new Uint8Array([0, 0, 0, 255, 140, 128, 128, 255, 0, 0, 255, 255])
    const all = compareImages(a, b)
    const grey = deltaE2000(srgbToLab([128, 128, 128]), srgbToLab([140, 128, 128]))
    const redBlue = deltaE2000(srgbToLab([255, 0, 0]), srgbToLab([0, 0, 255]))
    expect(all.count).toBe(3)
    expect(all.mean).toBeCloseTo((grey + redBlue) / 3, 6)
    expect(all.max).toBeCloseTo(redBlue, 6)
    expect(compareImages(a, b, (pixel) => pixel < 2)).toEqual({ mean: grey / 2, max: grey, count: 2 })
  })

  it('refuses images of different sizes', () => {
    expect(() => compareImages(new Uint8Array(8), new Uint8Array(4))).toThrow(RangeError)
  })
})
