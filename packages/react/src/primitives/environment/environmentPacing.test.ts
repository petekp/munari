import { describe, expect, it } from 'vitest'
import { nextBakeTime } from './environmentPacing'

function bakesInOneSecond(frameHz: number, maxBakesPerSecond: number): number {
  let due = -Infinity
  let bakes = 0
  for (let frame = 0; frame < frameHz; frame++) {
    const now = (frame * 1000) / frameHz
    if (now < due) continue
    bakes++
    due = nextBakeTime(now, due, maxBakesPerSecond)
  }
  return bakes
}

describe('live bake pacing', () => {
  it('gives the asked rate on a canvas whose frame interval does not divide it', () => {
    expect(bakesInOneSecond(60, 20)).toBe(20)
    expect(bakesInOneSecond(120, 30)).toBe(30)
    expect(bakesInOneSecond(60, 45)).toBe(45)
  })

  it('starts again from now after a deadline missed by a whole interval', () => {
    expect(nextBakeTime(1000, 100, 20)).toBe(1050)
    expect(nextBakeTime(120, 100, 20)).toBe(150)
  })
})
