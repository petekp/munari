import { describe, expect, it } from 'vitest'
import { allowanceFor, type Allowance } from './allowance.ts'
import { handoffPassed, type ReportHandoff } from './report.ts'

const onePixel: Allowance = { step: 'minimize', engine: 'snapdom', density: 2, direction: 'scene-to-page', occurrence: 2, pixels: 1, levels: 19, decision: 106 }
const everyFlight: Allowance = { step: 'flight', pixels: 1, levels: 19, decision: 106 }
const handoff = (pixels: number, maxDelta: number, allowance?: Allowance): ReportHandoff => ({ label: 'minimize scene-to-page (2 of 2)', worst: { pixels, maxDelta, interior: pixels }, maxDelta, allowance })

const row = (engine: string, density: number, ...labels: string[]) => ({ engine, density, handoffs: labels.map((label) => ({ label })) })
const genie = (engine: string, density: number) => row(engine, density, 'minimize page-to-scene', 'minimize scene-to-page', 'minimize page-to-scene', 'minimize scene-to-page')

describe('allowanceFor', () => {
  it('names only the handoffs of its step, engine, device scale, direction and occurrence', () => {
    expect(allowanceFor([onePixel], genie('snapdom', 2), 3)).toBe(onePixel)
    expect(allowanceFor([onePixel], genie('snapdom', 2), 1)).toBeUndefined()
    expect(allowanceFor([onePixel], genie('snapdom', 2), 2)).toBeUndefined()
    expect(allowanceFor([onePixel], genie('native', 2), 3)).toBeUndefined()
    expect(allowanceFor([onePixel], genie('snapdom', 1), 3)).toBeUndefined()
    expect(allowanceFor([onePixel], row('snapdom', 2, 'restore scene-to-page'), 0)).toBeUndefined()
  })

  it('names every engine, scale, direction and occurrence its decision leaves open', () => {
    expect(allowanceFor([everyFlight], row('native', 1, 'flight page-to-scene', 'flight scene-to-page'), 0)).toBe(everyFlight)
    expect(allowanceFor([everyFlight], row('snapdom', 2, 'flight page-to-scene', 'flight scene-to-page'), 1)).toBe(everyFlight)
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
})
