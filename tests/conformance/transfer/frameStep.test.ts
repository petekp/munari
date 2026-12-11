import { describe, expect, it } from 'vitest'
import { FRAME_STEP_CEILING_MS, IDLE_RESUME_STEP_MS, frameStepMs } from '@munari/core'

/** Wall ms from an animation's first frame to the frame its canvas clock reaches `durationMs`. */
function wallToFinish(durationMs: number, frameMs: number, idleGapMs: number): number {
  let canvasMs = frameStepMs(idleGapMs, true)
  let wallMs = 0
  while (canvasMs < durationMs) {
    wallMs += frameMs
    canvasMs += frameStepMs(frameMs, false)
  }
  return wallMs
}

describe('frame step', () => {
  it('steps a frame the loop asked for by the time since the previous frame', () => {
    expect(frameStepMs(80, false)).toBe(80)
    expect(frameStepMs(16.7, false)).toBe(16.7)
  })

  it('caps a frame the loop asked for at the ceiling', () => {
    expect(frameStepMs(5000, false)).toBe(FRAME_STEP_CEILING_MS)
  })

  it('steps the first frame after an idle gap by at most one 30 Hz frame', () => {
    expect(frameStepMs(60_000, true)).toBe(IDLE_RESUME_STEP_MS)
    expect(frameStepMs(10, true)).toBe(10)
  })

  it('never steps the clock backwards', () => {
    expect(frameStepMs(-4, false)).toBe(0)
    expect(frameStepMs(Number.NaN, true)).toBe(0)
  })

  it('ends a 400 ms animation on time at 12.5 frames a second', () => {
    expect(wallToFinish(400, 80, 10_000)).toBeLessThanOrEqual(400)
  })

  it('slows a 400 ms animation to four frames at one frame a second', () => {
    expect(wallToFinish(400, 1000, 10_000)).toBe(4000)
  })
})
