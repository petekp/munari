import { describe, expect, it } from 'vitest'
import { IncompleteScreencastError, leadingLeftoverCount, requireConsecutivePageFrames, requirePageFrameCoverage, requirePageFrameSpan } from './screencastCoverage'

// Each pair is [time in ms, page frame shown].
const frames = (rows: [number, number | null][]) => rows.map(([t, pageFrame]) => ({ t, pageFrame }))

describe('the page frames a recording needs for a visual verdict', () => {
  it('accepts every page frame recorded, however far apart the images are', () => {
    // Hosted recording, 2026-09-28: a 35.8 ms gap with no page frame skipped.
    expect(() => requirePageFrameCoverage(frames([[-11, 0], [4, 1], [20, 2], [56, 3], [74, 4], [85, 5], [110, 5], [153, 5]]), 0, 150))
      .not.toThrow()
  })

  it('ignores page frames skipped outside the requested interval', () => {
    expect(() => requirePageFrameCoverage(frames([[-60, 0], [-8, 4], [8, 5], [24, 6], [40, 7], [90, 12]]), 0, 30))
      .not.toThrow()
  })

  it('refuses a skipped page frame even when the images arrive 16 ms apart', () => {
    expect(() => requirePageFrameCoverage(frames([[-8, 0], [8, 1], [24, 3], [40, 4], [56, 5], [88, 6]]), 0, 80))
      .toThrow(IncompleteScreencastError)
  })

  it('names how many page frames went unrecorded', () => {
    expect(() => requirePageFrameCoverage(frames([[-1, 0], [400, 13]]), 0, 150)).toThrow('skipped 12 page frames after frame 0')
  })

  const unrecordedEnds: { rows: [number, number][] }[] = [
    { rows: [] },
    { rows: [[10, 0], [20, 1], [30, 2]] },
    { rows: [[-10, 0], [10, 1], [20, 2]] },
  ]
  it.each(unrecordedEnds)('refuses an interval with an unrecorded end: $rows', ({ rows }) => {
    expect(() => requirePageFrameCoverage(frames(rows), 0, 30)).toThrow(IncompleteScreencastError)
  })

  const disordered: { rows: [number, number][] }[] = [
    { rows: [[0, 0], [0, 1], [20, 2]] },
    { rows: [[0, 0], [20, 1], [10, 2]] },
    { rows: [[0, 0], [NaN, 1], [20, 2]] },
  ]
  it.each(disordered)('refuses invalid timestamp order: $rows', ({ rows }) => {
    expect(() => requirePageFrameCoverage(frames(rows), 0, 20)).toThrow('timestamps')
  })

  it('treats an unreadable page frame as a broken instrument, not a retry', () => {
    const unreadable = () => requirePageFrameCoverage(frames([[0, 0], [10, null], [20, 2]]), 0, 20)
    expect(unreadable).toThrow('no readable page frame')
    expect(unreadable).not.toThrow(IncompleteScreencastError)
  })

  it('treats a page frame that goes backward as a broken instrument', () => {
    const backward = () => requirePageFrameCoverage(frames([[0, 3], [10, 2], [20, 3]]), 0, 20)
    expect(backward).toThrow(Error)
    expect(backward).not.toThrow(IncompleteScreencastError)
  })
})

describe('the page frames a recording needs between two named page frames', () => {
  it('accepts consecutive frames from before the start to after the end', () => {
    expect(() => requirePageFrameSpan([null, 3, 4, 5, 5, 6, 7, 9], 4, 7)).not.toThrow()
  })

  it('refuses a recording that skipped a frame between the two', () => {
    expect(() => requirePageFrameSpan([3, 4, 6, 7], 4, 7)).toThrow(IncompleteScreencastError)
  })

  it('refuses a recording that never showed the end frame', () => {
    expect(() => requirePageFrameSpan([3, 4, 5, 6], 4, 8)).toThrow(IncompleteScreencastError)
  })

  it('refuses a recording that began after the start frame', () => {
    expect(() => requirePageFrameSpan([6, 7, 8], 4, 8)).toThrow(IncompleteScreencastError)
  })

  it('treats an unreadable image inside the span as a broken instrument', () => {
    const unreadable = () => requirePageFrameSpan([3, 4, null, 6, 7], 4, 7)
    expect(unreadable).toThrow('no readable page frame')
    expect(unreadable).not.toThrow(IncompleteScreencastError)
  })
})

describe('a recording begins at its first image that shows its own clock', () => {
  const trimmed = (rows: [number, number | null][]) => frames(rows).slice(leadingLeftoverCount(rows.map(([, shown]) => shown)))

  it('lets leading leftovers inside the interval pass once they are dropped', () => {
    const rows: [number, number | null][] = [[-40, null], [-25, null], [-8, null], [8, 1], [24, 2], [40, 3]]
    expect(() => requirePageFrameCoverage(frames(rows), 0, 30)).toThrow('no readable page frame')
    expect(() => requirePageFrameCoverage(trimmed(rows), 0, 30)).not.toThrow()
  })

  it('still refuses an unreadable image between readable ones', () => {
    const rows: [number, number | null][] = [[-40, null], [-8, 1], [8, null], [24, 3], [40, 4]]
    expect(() => requirePageFrameCoverage(trimmed(rows), -10, 30)).toThrow('no readable page frame')
  })

  it('drops nothing when the first image is readable', () => {
    expect(leadingLeftoverCount([1, null, 3])).toBe(0)
  })

  it('drops nothing when no image shows the clock, so the gate fails', () => {
    expect(leadingLeftoverCount([null, null])).toBe(0)
    expect(() => requireConsecutivePageFrames([null, null])).toThrow('no readable page frame')
  })
})
