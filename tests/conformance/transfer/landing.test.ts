// The landing law.
//
// Overlapping Surfaces that cross at the same time must not hide each other's page
// copies, and a backdrop-reading Surface must not land over one still waiting below
// it. Each case states the stacking and readiness it starts from.

import { describe, expect, it } from 'vitest'
import { landingWithheld, type LandingCandidate, type LandingRect } from '@munari/core'

const box = (left: number, top: number, right: number, bottom: number): LandingRect => ({ left, top, right, bottom })
const BELOW = box(0, 0, 200, 120)
const ABOVE = box(100, 60, 260, 180)
const APART = box(400, 400, 500, 500)
const WAIT = 500

const surface = (overrides: Partial<LandingCandidate>): LandingCandidate => ({
  rank: 0,
  canLand: true,
  readsBackdrop: false,
  cover: BELOW,
  pageBox: BELOW,
  waitedMs: 0,
  ...overrides,
})

describe('landingWithheld', () => {
  it('holds back a Surface that would cover the page copy of one still lifting above it', () => {
    const lower = surface({ rank: 0 })
    const upper = surface({ rank: 1, canLand: false, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([lower, upper], WAIT)).toEqual([true, false])
  })

  it('lands overlapping Surfaces together once both can draw color', () => {
    const lower = surface({ rank: 0 })
    const upper = surface({ rank: 1, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([lower, upper], WAIT)).toEqual([false, false])
  })

  it('lets an opaque Surface above land before the one below it', () => {
    const lower = surface({ rank: 0, canLand: false })
    const upper = surface({ rank: 1, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([lower, upper], WAIT)).toEqual([false, false])
  })

  it('holds back a backdrop-reading Surface over one still waiting below it', () => {
    const lower = surface({ rank: 0, canLand: false })
    const glass = surface({ rank: 1, readsBackdrop: true, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([lower, glass], WAIT)).toEqual([false, true])
  })

  it('holds back every member of a group when the law holds back one', () => {
    const member = surface({ rank: 0, group: 0 })
    const apartMember = surface({ rank: 1, group: 0, cover: APART, pageBox: null })
    const upper = surface({ rank: 2, canLand: false, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([member, apartMember, upper], WAIT)).toEqual([true, true, false])
    expect(landingWithheld([member, { ...apartMember, group: 1 }, upper], WAIT)).toEqual([true, false, false])
  })

  it('carries a hold down a stack', () => {
    const bottom = surface({ rank: 0 })
    const middle = surface({ rank: 1, cover: ABOVE, pageBox: ABOVE })
    const topOverMiddle = box(210, 125, 300, 220)
    const top = surface({ rank: 2, canLand: false, cover: topOverMiddle, pageBox: topOverMiddle })
    expect(landingWithheld([bottom, middle, top], WAIT)).toEqual([true, true, false])
    expect(landingWithheld([bottom, middle, { ...top, cover: APART, pageBox: APART }], WAIT)).toEqual([false, false, false])
  })

  it('ignores Surfaces that do not overlap', () => {
    const lower = surface({ rank: 0 })
    expect(landingWithheld([lower, surface({ rank: 1, canLand: false, cover: APART, pageBox: APART })], WAIT)).toEqual([false, false])
  })

  it('counts a Surface above with no page box as nothing to hide', () => {
    const lower = surface({ rank: 0 })
    const upper = surface({ rank: 1, canLand: false, cover: ABOVE, pageBox: null })
    expect(landingWithheld([lower, upper], WAIT)).toEqual([false, false])
  })

  it('holds Surfaces below for one above that covers none of the canvas while its page copy shows', () => {
    const lower = surface({ rank: 0 })
    const upper = surface({ rank: 1, canLand: false, cover: null, pageBox: ABOVE })
    expect(landingWithheld([lower, upper], WAIT)).toEqual([true, false])
  })

  it('lets a Surface that covers none of the canvas land at once', () => {
    const offCanvas = surface({ rank: 0, cover: null })
    const upper = surface({ rank: 1, canLand: false, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([offCanvas, upper], WAIT)).toEqual([false, false])
    const glass = surface({ rank: 1, readsBackdrop: true, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([surface({ rank: 0, canLand: false, cover: null }), glass], WAIT)).toEqual([false, false])
  })

  it('lands a Surface that has waited the whole bound', () => {
    const lower = surface({ rank: 0, waitedMs: WAIT })
    const upper = surface({ rank: 1, canLand: false, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([lower, upper], WAIT)).toEqual([false, false])
    expect(landingWithheld([{ ...lower, waitedMs: WAIT - 1 }, upper], WAIT)).toEqual([true, false])
  })
})
