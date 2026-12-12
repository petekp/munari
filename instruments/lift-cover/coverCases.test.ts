import { describe, expect, it } from 'vitest'
import { BOUND_COVER_GRACE_MS, BOUND_COVER_SUBMISSIONS, caseTotals, coverCase, coverEpisodes, coverWaitedOut, overlongBoundCovers, type CoverInstance } from './coverCases.ts'

const instance = (overrides: Partial<CoverInstance>): CoverInstance => ({
  frame: 10,
  t: 100,
  hidden: 'glass',
  hiddenLabel: 'Glass',
  phase: 'lifting',
  liftFrame: 5,
  cover: 'signal',
  coverLabel: 'Signal',
  coverColorFrame: 8,
  coverWaitMs: 0,
  above: true,
  area: 50,
  boxArea: 100,
  ...overrides,
})

describe('coverCase', () => {
  it('ignores a held Surface stacked under the one that draws over it', () => {
    expect(coverCase(instance({ above: false }))).toBeNull()
    expect(coverCase(instance({ above: null }))).toBeNull()
  })

  it('names a Surface that is not crossing held-on-page', () => {
    expect(coverCase(instance({ phase: 'page', liftFrame: null }))).toBe('held-on-page')
  })

  it('tells a cover that landed during the lift from one that landed before it', () => {
    expect(coverCase(instance({ liftFrame: 5, coverColorFrame: 8 }))).toBe('landed-first')
    expect(coverCase(instance({ liftFrame: 5, coverColorFrame: 5 }))).toBe('landed-first')
    expect(coverCase(instance({ liftFrame: 5, coverColorFrame: 2 }))).toBe('landed-before-lift')
  })
})

describe('coverEpisodes', () => {
  it('counts one frame once however many draws cover the held box', () => {
    const episodes = coverEpisodes([instance({ area: 20 }), instance({ area: 60 })])
    expect(episodes).toEqual([expect.objectContaining({ caseId: 'landed-first', frames: 1, maxShare: 0.6 })])
  })

  it('splits a pair into two episodes across a frame it was not hidden', () => {
    const frameTimes: number[] = []
    frameTimes[12] = 116
    const episodes = coverEpisodes([
      instance({ frame: 10, t: 100 }),
      instance({ frame: 11, t: 108 }),
      instance({ frame: 13, t: 125 }),
    ], frameTimes, 400)
    expect(episodes.map((episode) => [episode.firstFrame, episode.frames, episode.shownMs])).toEqual([[10, 2, 16], [13, 1, 275]])
    expect(caseTotals(episodes)['landed-first']).toEqual({ episodes: 2, frames: 3, maxFrames: 2 })
    expect(caseTotals(episodes)['held-on-page']).toEqual({ episodes: 0, frames: 0, maxFrames: 0 })
  })
})

describe('covers at the landing bound', () => {
  const run = (count: number, overrides: Partial<CoverInstance> = {}) =>
    Array.from({ length: count }, (_, i) => instance({ frame: 10 + i, t: i * 100, ...overrides }))
  const times = Array.from({ length: 40 }, (_, frame) => (frame - 10) * 100)
  const longestAllowed = BOUND_COVER_GRACE_MS / 100 + 1 + BOUND_COVER_SUBMISSIONS

  it('counts a cover from the moment the covering Surface has waited the whole bound', () => {
    expect(coverWaitedOut(instance({ coverWaitMs: 1999.9 }), 2000)).toBe(false)
    expect(coverWaitedOut(instance({ coverWaitMs: 2000 }), 2000)).toBe(true)
  })

  it('allows a grace period and then a fixed count of submissions', () => {
    expect(overlongBoundCovers(coverEpisodes(run(longestAllowed), times), times)).toEqual([])
    expect(overlongBoundCovers(coverEpisodes(run(longestAllowed + 1), times), times)).toEqual([expect.objectContaining({ frames: longestAllowed + 1 })])
    expect(overlongBoundCovers(coverEpisodes(run(longestAllowed + 1, { liftFrame: 20, coverColorFrame: 2 }), times), times)).toHaveLength(1)
  })

  it('leaves a page hold after the bound to the land deadline', () => {
    expect(overlongBoundCovers(coverEpisodes(run(30, { phase: 'page', liftFrame: null }), times), times)).toEqual([])
  })
})
