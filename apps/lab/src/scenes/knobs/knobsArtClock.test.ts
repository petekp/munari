import { describe, expect, it } from 'vitest'
import { advanceDrift, stepFade } from './knobsArtClock'

describe('advanceDrift', () => {
  it('advances by elapsed time × rest-clock rate × speed', () => {
    expect(advanceDrift(3, 0.5, 1, { speed: 1.5, power: true })).toBeCloseTo(3.75)
    expect(advanceDrift(3, 0.5, 0.5, { speed: 2, power: true })).toBeCloseTo(3.5)
  })

  it('holds still with the power off, at speed 0, and while the clock rests', () => {
    expect(advanceDrift(3, 0.5, 1, { speed: 1.5, power: false })).toBe(3)
    expect(advanceDrift(3, 0.5, 1, { speed: 0, power: true })).toBe(3)
    expect(advanceDrift(3, 0.5, 0, { speed: 1.5, power: true })).toBe(3)
  })
})

describe('stepFade — the picture dies dark, it does not blink off', () => {
  it('is pure and frame-rate independent — one 0.5s step equals thirty 1/60 steps', () => {
    let lit = 1
    for (let i = 0; i < 30; i++) lit = stepFade(lit, 0, 1 / 60)
    expect(lit).toBeCloseTo(stepFade(1, 0, 0.5), 9)
  })

  it('falls monotonically toward a dropped power switch', () => {
    let lit = 1
    let prev = lit
    for (let i = 0; i < 60; i++) {
      lit = stepFade(lit, 0, 1 / 60)
      expect(lit).toBeLessThan(prev)
      expect(lit).toBeGreaterThanOrEqual(0)
      prev = lit
    }
  })

  it('is effectively dark within a second and a half', () => {
    let lit = 1
    for (let i = 0; i < 90; i++) lit = stepFade(lit, 0, 1 / 60)
    expect(lit).toBeLessThan(0.02)
  })

  it('relights along the same curve', () => {
    let lit = 0
    for (let i = 0; i < 90; i++) lit = stepFade(lit, 1, 1 / 60)
    expect(lit).toBeGreaterThan(0.98)
  })
})
