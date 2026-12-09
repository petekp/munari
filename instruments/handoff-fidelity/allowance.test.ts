import { describe, expect, it } from 'vitest'
import { acceptsShade, allowanceFor, type Allowance } from './allowance.ts'
import { handoffPassed, type ReportHandoff } from './report.ts'

const onePixel: Allowance = { step: 'minimize', engine: 'snapdom', density: 2, direction: 'scene-to-page', pixels: 1, levels: 19, decision: 106 }
const oneLevel: Allowance = { step: 'flight', levels: 1, decision: 107 }
const handoff = (pixels: number, maxDelta: number, allowance?: Allowance): ReportHandoff => ({ label: 'minimize scene-to-page (2 of 2)', worst: { pixels, maxDelta, interior: pixels }, maxDelta, allowance })

describe('allowanceFor', () => {
  it('names only the handoffs of its step, engine, device scale and direction', () => {
    expect(allowanceFor([onePixel], 'snapdom', 2, 'minimize scene-to-page (2 of 2)')).toBe(onePixel)
    expect(allowanceFor([onePixel], 'native', 2, 'minimize scene-to-page (2 of 2)')).toBeUndefined()
    expect(allowanceFor([onePixel], 'snapdom', 1, 'minimize scene-to-page (2 of 2)')).toBeUndefined()
    expect(allowanceFor([onePixel], 'snapdom', 2, 'minimize page-to-scene (1 of 2)')).toBeUndefined()
    expect(allowanceFor([onePixel], 'snapdom', 2, 'restore scene-to-page (1 of 1)')).toBeUndefined()
  })

  it('names every engine, scale and direction its decision leaves open', () => {
    expect(allowanceFor([oneLevel], 'native', 1, 'flight page-to-scene (1 of 2)')).toBe(oneLevel)
    expect(allowanceFor([oneLevel], 'snapdom', 2, 'flight scene-to-page (2 of 2)')).toBe(oneLevel)
  })
})

describe('handoffPassed under an allowance', () => {
  it('passes one pixel at nineteen levels and fails a second pixel or a twentieth level', () => {
    expect(handoffPassed(handoff(1, 19, onePixel))).toBe(true)
    expect(handoffPassed(handoff(2, 19, onePixel))).toBe(false)
    expect(handoffPassed(handoff(1, 20, onePixel))).toBe(false)
    expect(handoffPassed(handoff(1, 19))).toBe(false)
  })

  it('judges the largest delta of any frame, not only the frame with the most differing pixels', () => {
    expect(handoffPassed({ ...handoff(1, 19, onePixel), maxDelta: 40 })).toBe(false)
  })

  it('passes any number of one-level pixels and fails two levels', () => {
    expect(handoffPassed(handoff(29_372, 1, oneLevel))).toBe(true)
    expect(handoffPassed(handoff(1, 2, oneLevel))).toBe(false)
  })
})

describe('acceptsShade', () => {
  it('accepts a shade on every pixel only without a pixel count and at or below its levels', () => {
    expect([acceptsShade(oneLevel, 1), acceptsShade(oneLevel, 2), acceptsShade(onePixel, 1), acceptsShade(undefined, 1), acceptsShade(oneLevel, undefined)]).toEqual([true, false, false, false, false])
  })
})
