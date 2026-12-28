// Pure conformance checks for CSS Images Level 3 object-fit / object-position
// placement and clipping math (`@munari/core`).
import { describe, expect, it } from 'vitest'
import { computeObjectFitPlacement, parseObjectPosition } from '@munari/core'

describe('parseObjectPosition', () => {
  it('resolves percentages, pixels, keywords, swapped keywords, and negatives', () => {
    expect(parseObjectPosition('50% 50%', 200, 100, 100, 50)).toEqual([50, 25])
    expect(parseObjectPosition('20% 80%', 200, 100, 100, 50)).toEqual([20, 40])
    expect(parseObjectPosition('12px -4px', 200, 100, 100, 50)).toEqual([12, -4])
    expect(parseObjectPosition('left bottom', 200, 100, 100, 50)).toEqual([0, 50])
    expect(parseObjectPosition('right top', 200, 100, 100, 50)).toEqual([100, 0])
    expect(parseObjectPosition('top left', 200, 100, 100, 50)).toEqual([0, 0])
    expect(parseObjectPosition('top', 200, 100, 100, 50)).toEqual([50, 0])
    expect(parseObjectPosition('0 0', 200, 100, 100, 50)).toEqual([0, 0])
  })

  it('resolves calc() sums/differences and 4-token edge-offset syntax', () => {
    expect(parseObjectPosition('calc(100% - 10px) 0%', 200, 100, 100, 50)).toEqual([90, 0])
    expect(parseObjectPosition('calc(50% + 12.5px) calc(100% - 10px)', 200, 100, 100, 50)).toEqual([62.5, 40])
    expect(parseObjectPosition('calc(100% + -10px) 0', 200, 100, 100, 50)).toEqual([90, 0])
    expect(parseObjectPosition('right 10px top 0', 200, 100, 100, 50)).toEqual([90, 0])
    expect(parseObjectPosition('bottom 12px right 10px', 200, 100, 100, 50)).toEqual([90, 38])
  })

  it('returns null for empty, malformed, or unsupported expressions', () => {
    expect(parseObjectPosition('', 200, 100, 100, 50)).toBeNull()
    expect(parseObjectPosition('auto bad', 200, 100, 100, 50)).toBeNull()
    expect(parseObjectPosition('calc(100% - 2em) 0%', 200, 100, 100, 50)).toBeNull()
    expect(parseObjectPosition('calc(100% / 2) 0%', 200, 100, 100, 50)).toBeNull()
    expect(parseObjectPosition('min(50%, 10px) 0%', 200, 100, 100, 50)).toBeNull()
    expect(parseObjectPosition('left 10px right 20px', 200, 100, 100, 50)).toBeNull()
    expect(parseObjectPosition('calc(100% - 10px 0%', 200, 100, 100, 50)).toBeNull()
  })
})

describe('computeObjectFitPlacement', () => {
  it('handles fill across mismatched aspect ratios', () => {
    expect(computeObjectFitPlacement({
      naturalWidth: 200, naturalHeight: 100, boxWidth: 100, boxHeight: 100,
      objectFit: 'fill', objectPosition: '50% 50%',
    })).toEqual({ dx: 0, dy: 0, dw: 100, dh: 100 })
  })

  it('handles contain for wide-in-tall and tall-in-wide boxes', () => {
    expect(computeObjectFitPlacement({
      naturalWidth: 200, naturalHeight: 100, boxWidth: 100, boxHeight: 100,
      objectFit: 'contain', objectPosition: '50% 50%',
    })).toEqual({ dx: 0, dy: 25, dw: 100, dh: 50 })
    expect(computeObjectFitPlacement({
      naturalWidth: 100, naturalHeight: 200, boxWidth: 100, boxHeight: 100,
      objectFit: 'contain', objectPosition: '50% 100%',
    })).toEqual({ dx: 25, dy: 0, dw: 50, dh: 100 })
  })

  it('handles cover with percentage offset', () => {
    const placed = computeObjectFitPlacement({
      naturalWidth: 240, naturalHeight: 120, boxWidth: 120, boxHeight: 120,
      objectFit: 'cover', objectPosition: '25% 50%',
    })
    expect(placed).toEqual({ dx: -30, dy: 0, dw: 240, dh: 120 })
  })

  it('distinguishes scale-down from none and contain when media is smaller or larger', () => {
    const small = { naturalWidth: 80, naturalHeight: 40, boxWidth: 200, boxHeight: 200, objectPosition: '50% 50%' }
    expect(computeObjectFitPlacement({ ...small, objectFit: 'scale-down' }))
      .toEqual({ dx: 60, dy: 80, dw: 80, dh: 40 })
    expect(computeObjectFitPlacement({ ...small, objectFit: 'contain' }))
      .toEqual({ dx: 0, dy: 50, dw: 200, dh: 100 })

    const large = { naturalWidth: 400, naturalHeight: 200, boxWidth: 200, boxHeight: 200, objectPosition: '50% 50%' }
    expect(computeObjectFitPlacement({ ...large, objectFit: 'scale-down' }))
      .toEqual({ dx: 0, dy: 50, dw: 200, dh: 100 })
    expect(computeObjectFitPlacement({ ...large, objectFit: 'none' }))
      .toEqual({ dx: -100, dy: 0, dw: 400, dh: 200 })
  })

  it('returns null for invalid dimensions, unknown fit, or unsupported position', () => {
    const base = { naturalWidth: 100, naturalHeight: 100, boxWidth: 100, boxHeight: 100, objectFit: 'none', objectPosition: '50% 50%' }
    expect(computeObjectFitPlacement({ ...base, naturalWidth: 0 })).toBeNull()
    expect(computeObjectFitPlacement({ ...base, boxHeight: -10 })).toBeNull()
    expect(computeObjectFitPlacement({ ...base, naturalHeight: Number.NaN })).toBeNull()
    expect(computeObjectFitPlacement({ ...base, objectFit: 'bogus' })).toBeNull()
    expect(computeObjectFitPlacement({ ...base, objectPosition: 'calc(100% - 1em) 0%' })).toBeNull()
  })
})
