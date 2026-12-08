import { describe, expect, it } from 'vitest'
import { paintedOffset } from './logoPaintLaw'

describe('paintedOffset', () => {
  it('rounds each transformed layer on its own, where rounding the sum lands a device pixel away', () => {
    expect(paintedOffset(324.3905, -39.5235, 1)).toBe(284)
    expect(paintedOffset(433.8355, -33.6835, 2)).toBe(400.5)
    expect(paintedOffset(484.234, -37.281, 2)).toBe(446.5)
  })

  it('agrees with rounding the sum when both offsets round the same way', () => {
    expect(paintedOffset(248.0785, -36.7265, 1)).toBe(211)
    expect(paintedOffset(220.5, -36, 1)).toBe(185)
  })
})
