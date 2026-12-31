import { describe, expect, it } from 'vitest'
import { paceProblems, summaryOf, trailsOf, type DragBlock } from './report.mjs'

const FRAME_MS = 1000 / 60

function dragCapturedEvery(every: number, { arm = 'built', frameMs = FRAME_MS, missedBy = 0 } = {}): DragBlock {
  let readAt = 0
  const frames = Array.from({ length: 120 }, (_, i) => {
    const time = i * frameMs
    if (i % every === 0) readAt = time
    return { time, hand: i, handAt: time - 8, shown: i - (i % every), readAt, pixels: null, moving: i < 100 }
  })
  const captures = frames.filter((_, i) => i % every === 0).map(({ time, moving }) => ({ startedAt: time, finishedAt: time + 4, moving }))
  return { arm, round: 0, frames, captures, settledMs: 20, missedBy }
}

describe('trailsOf', () => {
  it('counts the frames until a picture was made after each move', () => {
    expect(trailsOf(dragCapturedEvery(1).frames).every((trail) => trail === 0)).toBe(true)
    expect(Math.max(...trailsOf(dragCapturedEvery(10).frames))).toBe(9)
  })

  it('never ends for a move that no picture follows', () => {
    const { frames } = dragCapturedEvery(1)
    expect(trailsOf(frames.map((frame) => ({ ...frame, readAt: -1 })))).toContain(Infinity)
  })
})

describe('summaryOf', () => {
  it('reads the rates and the long frames of the moving part', () => {
    const smooth = summaryOf(dragCapturedEvery(10))
    expect(smooth.fps).toBeCloseTo(60, 5)
    expect(smooth.over20).toBe(0)
    expect(smooth.captures).toBeCloseTo(6, 0)
    expect(summaryOf(dragCapturedEvery(10, { frameMs: 25 })).over20).toBe(1)
  })
})

describe('paceProblems', () => {
  const gap = dragCapturedEvery(10, { arm: 'gap' })

  it('passes a thumb that keeps up with the hand', () => {
    expect(paceProblems({ card: 'small', blocks: [gap, dragCapturedEvery(1)] })).toEqual([])
  })

  it.each([
    ['the old gap', [gap, dragCapturedEvery(10)], 'within 2 frames of the hand'],
    ['a scene that slowed down', [gap, dragCapturedEvery(1, { frameMs: 25 })], 'frames a second'],
    ['a lost last place', [gap, dragCapturedEvery(1, { missedBy: 10 })], 'the last place'],
    ['a run where the old gap keeps up', [dragCapturedEvery(1, { arm: 'gap' }), dragCapturedEvery(1)], 'cannot tell'],
  ])('names %s', (_, blocks, problem) => {
    expect(paceProblems({ card: 'small', blocks })).toEqual([expect.stringContaining(problem)])
  })
})
