import { describe, expect, it } from 'vitest'
import { createFrameStepClock, frameStepMs, IDLE_RESUME_STEP_MS } from '@munari/core'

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
    expect(frameStepMs(5000, false)).toBe(100)
  })

  it('steps the first frame after an idle gap by at most one 30 Hz frame', () => {
    expect(frameStepMs(60_000, true)).toBeCloseTo(33.3, 1)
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

describe('createFrameStepClock', () => {
  it('caps idle resume at IDLE_RESUME_STEP_MS before any active frames are observed', () => {
    const clock = createFrameStepClock()
    expect(clock.resumeStepMs()).toBeCloseTo(IDLE_RESUME_STEP_MS, 5)
    expect(clock.step(500, true)).toBeCloseTo(IDLE_RESUME_STEP_MS, 5)
  })

  it('adapts the idle-resume cap to 120 Hz and 60 Hz active streams', () => {
    const fast = createFrameStepClock()
    for (let i = 0; i < 5; i++) fast.step(1000 / 120, false)
    expect(fast.step(500, true)).toBeCloseTo(1000 / 120, 4)

    const standard = createFrameStepClock()
    for (let i = 0; i < 5; i++) standard.step(1000 / 60, false)
    expect(standard.step(500, true)).toBeCloseTo(1000 / 60, 4)
  })

  it('ignores a single hitch frame in a 120 Hz stream via rolling median', () => {
    const clock = createFrameStepClock()
    for (let i = 0; i < 4; i++) clock.step(1000 / 120, false)
    clock.step(45, false)
    expect(clock.step(500, true)).toBeCloseTo(1000 / 120, 4)
  })

  it('transitions from 120 Hz to 60 Hz within three active frames', () => {
    const clock = createFrameStepClock()
    for (let i = 0; i < 5; i++) clock.step(1000 / 120, false)
    for (let i = 0; i < 3; i++) clock.step(1000 / 60, false)
    expect(clock.step(500, true)).toBeCloseTo(1000 / 60, 4)
  })

  it('clamps slow intervals to IDLE_RESUME_STEP_MS, ignores sub-3 ms ticks, and enforces the 240 Hz floor', () => {
    const slow = createFrameStepClock()
    for (let i = 0; i < 5; i++) slow.step(80, false)
    expect(slow.step(500, true)).toBeCloseTo(IDLE_RESUME_STEP_MS, 5)

    const jitter = createFrameStepClock()
    for (let i = 0; i < 5; i++) jitter.step(1000 / 120, false)
    for (let i = 0; i < 5; i++) jitter.step(1.5, false)
    expect(jitter.step(500, true)).toBeCloseTo(1000 / 120, 4)

    const ultra = createFrameStepClock()
    for (let i = 0; i < 5; i++) ultra.step(3.2, false)
    expect(ultra.step(500, true)).toBeCloseTo(1000 / 240, 5)
  })
})
