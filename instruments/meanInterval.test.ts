import { describe, expect, it } from 'vitest'
import { intervalText, meanInterval } from './meanInterval.mjs'

describe('meanInterval', () => {
  it('uses the t quantile of a small sample', () => {
    const { mean, low, high } = meanInterval([1, 2, 3, 4, 5])
    expect(mean).toBe(3)
    expect(low).toBeCloseTo(3 - 2.776 * Math.sqrt(2.5 / 5), 6)
    expect(high).toBeCloseTo(3 + 2.776 * Math.sqrt(2.5 / 5), 6)
  })

  it.each([[41, 2.0211], [61, 2.0003], [121, 1.9799]])('matches the published t quantile for %i values', (count, quantile) => {
    const values = Array.from({ length: count }, (_, index) => index)
    const variance = (count * (count + 1)) / 12
    const { mean, high } = meanInterval(values)
    expect((high - mean) / Math.sqrt(variance / count)).toBeCloseTo(quantile, 3)
  })

  it('prints the mean before its interval', () => {
    expect(intervalText([1, 2, 3, 4, 5])).toBe('3.000 (95 % interval 1.037 to 4.963)')
  })
})
