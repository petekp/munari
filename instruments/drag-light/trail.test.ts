import { describe, expect, it } from 'vitest'
import { judgeTrail, stepsOf, trailOf } from './trail.ts'

const PERIOD = 1000 / 60
const times = new Map(Array.from({ length: 200 }, (_, frame) => [frame, frame * PERIOD]))

/** A drag at 4 px a frame whose picture shows each input `late` frames after its next one. */
function drag(late: number, missing: (frame: number) => boolean = () => false) {
  const inputs = Array.from({ length: 60 }, (_, i) => ({ time: i * PERIOD + 5, frame: i, place: i * 4 }))
  const images = Array.from({ length: 100 }, (_, i) => ({ frame: i + 1, place: Math.min(59, Math.max(0, i - late)) * 4 }))
    .filter((image) => !missing(image.frame))
  return stepsOf(inputs).map((step) => trailOf(step, images, times, PERIOD))
}

describe('drag trail', () => {
  it('scores 1 for an input shown in its next frame, and one more for each frame of delay', () => {
    for (const late of [0, 1, 3]) {
      expect(new Set(drag(late).map((trail) => trail.high))).toEqual(new Set([1 + late]))
    }
  })

  it('counts the time an input waited for a busy page', () => {
    const step = { time: 0, frame: 4, place: 10, direction: 1 }
    expect(trailOf(step, [{ frame: 5, place: 10 }], times, PERIOD).high).toBe(5)
  })

  it('passes two refreshes and fails three', () => {
    expect(judgeTrail(Array.from({ length: 6 }, () => drag(1))).verdict).toBe('pass')
    expect(judgeTrail(Array.from({ length: 6 }, () => drag(2))).verdict).toBe('fail')
  })

  it('leaves a verdict open when missing frames could change it', () => {
    const verdict = judgeTrail(Array.from({ length: 6 }, () => drag(1, (frame) => frame % 3 === 0)))
    expect(verdict.unverified).toBeGreaterThan(0)
    expect(verdict.verdict).toBe('undecided')
  })

  it('never calls a step on time when no image shows it', () => {
    const step = { time: 0, frame: 0, place: 50, direction: 1 }
    expect(trailOf(step, [{ frame: 1, place: 10 }], times, PERIOD).low).toBe(Infinity)
  })

  it('follows a drag back the other way', () => {
    const step = { time: 5, frame: 1, place: 20, direction: -1 }
    expect(trailOf(step, [{ frame: 2, place: 24 }, { frame: 3, place: 20 }], times, PERIOD).high).toBe(3)
  })
})
