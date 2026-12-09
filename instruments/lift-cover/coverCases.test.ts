import { describe, expect, it } from 'vitest'
import { caseTotals, coverCase, coverEpisodes, type CoverInstance } from './coverCases.ts'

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
