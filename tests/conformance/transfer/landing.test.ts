// The landing law.
//
// Overlapping Surfaces that cross at the same time must not hide each other's page
// copies, and a backdrop-reading Surface must not land over one still waiting below
// it. Each case states the stacking and readiness it starts from.

import { describe, expect, it } from 'vitest'
import { landingGroupUnready, landingWithheld, projectedCover, type ClipCorner, type LandingCandidate, type LandingRect } from '@munari/core'

const box = (left: number, top: number, right: number, bottom: number): LandingRect => ({ left, top, right, bottom })
const BELOW = box(0, 0, 200, 120)
const ABOVE = box(100, 60, 260, 180)
const APART = box(400, 400, 500, 500)
const WAIT = 500

const inOrder = (i: number, j: number) => i > j

const surface = (overrides: Partial<LandingCandidate>): LandingCandidate => ({
  canLand: true,
  readsBackdrop: false,
  cover: BELOW,
  pageBox: BELOW,
  waitedMs: 0,
  ...overrides,
})

describe('landingWithheld', () => {
  it('holds back a Surface that would cover the page copy of one still lifting above it', () => {
    const lower = surface({})
    const upper = surface({ canLand: false, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([lower, upper], inOrder, WAIT)).toEqual([true, false])
  })

  it('lands overlapping Surfaces together once both can draw color', () => {
    const lower = surface({})
    const upper = surface({ cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([lower, upper], inOrder, WAIT)).toEqual([false, false])
  })

  it('lets an opaque Surface above land before the one below it', () => {
    const lower = surface({ canLand: false })
    const upper = surface({ cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([lower, upper], inOrder, WAIT)).toEqual([false, false])
  })

  it('holds back a backdrop-reading Surface over one still waiting below it', () => {
    const lower = surface({ canLand: false })
    const glass = surface({ readsBackdrop: true, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([lower, glass], inOrder, WAIT)).toEqual([false, true])
  })

  it('holds back every member of a group when the law holds back one', () => {
    const member = surface({ group: 0 })
    const apartMember = surface({ group: 0, cover: APART, pageBox: null })
    const upper = surface({ canLand: false, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([member, apartMember, upper], inOrder, WAIT)).toEqual([true, true, false])
    expect(landingWithheld([member, { ...apartMember, group: 1 }, upper], inOrder, WAIT)).toEqual([true, false, false])
  })

  it('holds a group member that can land while another member cannot, however long it waited', () => {
    const ready = surface({ group: 0, waitedMs: WAIT })
    const unready = surface({ group: 0, canLand: false, cover: APART, pageBox: APART })
    expect(landingWithheld([ready, unready], inOrder, WAIT)).toEqual([true, false])
    expect(landingWithheld([ready, { ...unready, group: 1 }], inOrder, WAIT)).toEqual([false, false])
  })

  it('lands the whole group once one member has waited its bound', () => {
    const blocked = surface({ group: 0 })
    const waitedOut = surface({ group: 0, cover: APART, pageBox: null, waitedMs: WAIT })
    const upper = surface({ canLand: false, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([blocked, waitedOut, upper], inOrder, WAIT)).toEqual([false, false, false])
    expect(landingWithheld([blocked, { ...waitedOut, waitedMs: WAIT - 1 }, upper], inOrder, WAIT)).toEqual([true, true, false])
  })

  it('reads which of two Surfaces ends above from the binding, pair by pair', () => {
    const first = surface({})
    const second = surface({ canLand: false, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([first, second], inOrder, WAIT)).toEqual([true, false])
    expect(landingWithheld([first, second], (i, j) => i < j, WAIT)).toEqual([false, false])
  })

  it('carries a hold down a stack', () => {
    const bottom = surface({})
    const middle = surface({ cover: ABOVE, pageBox: ABOVE })
    const topOverMiddle = box(210, 125, 300, 220)
    const top = surface({ canLand: false, cover: topOverMiddle, pageBox: topOverMiddle })
    expect(landingWithheld([bottom, middle, top], inOrder, WAIT)).toEqual([true, true, false])
    expect(landingWithheld([bottom, middle, { ...top, cover: APART, pageBox: APART }], inOrder, WAIT)).toEqual([false, false, false])
  })

  it('ignores Surfaces that do not overlap', () => {
    const lower = surface({})
    expect(landingWithheld([lower, surface({ canLand: false, cover: APART, pageBox: APART })], inOrder, WAIT)).toEqual([false, false])
  })

  it('counts a Surface above with no page box as nothing to hide', () => {
    const lower = surface({})
    const upper = surface({ canLand: false, cover: ABOVE, pageBox: null })
    expect(landingWithheld([lower, upper], inOrder, WAIT)).toEqual([false, false])
  })

  it('holds Surfaces below for one above that covers none of the canvas while its page copy shows', () => {
    const lower = surface({})
    const upper = surface({ canLand: false, cover: null, pageBox: ABOVE })
    expect(landingWithheld([lower, upper], inOrder, WAIT)).toEqual([true, false])
  })

  it('lets a Surface that covers none of the canvas land at once', () => {
    const offCanvas = surface({ cover: null })
    const upper = surface({ canLand: false, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([offCanvas, upper], inOrder, WAIT)).toEqual([false, false])
    const glass = surface({ readsBackdrop: true, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([surface({ canLand: false, cover: null }), glass], inOrder, WAIT)).toEqual([false, false])
  })

  it('lands a Surface that has waited the whole bound', () => {
    const lower = surface({ waitedMs: WAIT })
    const upper = surface({ canLand: false, cover: ABOVE, pageBox: ABOVE })
    expect(landingWithheld([lower, upper], inOrder, WAIT)).toEqual([false, false])
    expect(landingWithheld([{ ...lower, waitedMs: WAIT - 1 }, upper], inOrder, WAIT)).toEqual([true, false])
  })
})

describe('landingGroupUnready', () => {
  it('names a group with a member that cannot land, and never a candidate alone', () => {
    const ready = surface({ group: 0 })
    const unready = surface({ group: 0, canLand: false })
    expect(landingGroupUnready([ready, unready], ready)).toBe(true)
    expect(landingGroupUnready([ready, { ...unready, canLand: true }], ready)).toBe(false)
    expect(landingGroupUnready([unready], unready)).toBe(false)
    expect(landingGroupUnready([surface({ canLand: false })], surface({ canLand: false }))).toBe(false)
  })
})

describe('projectedCover', () => {
  const inFront: ClipCorner[] = [[-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, 1]]
  const oneBehind: ClipCorner[] = [[-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, -1]]

  it('bounds the projected corners of a quad in front of the camera', () => {
    expect(projectedCover(inFront, 100, 100)).toEqual({ left: 0, top: 0, right: 100, bottom: 100 })
  })

  it('reaches past the canvas only on the side a corner behind the camera lies toward', () => {
    const cover = projectedCover(oneBehind, 100, 100)
    expect(cover?.left).toBeCloseTo(0)
    expect(cover?.bottom).toBeCloseTo(100)
    expect(cover?.right).toBeGreaterThan(1e6)
    expect(cover?.top).toBeLessThan(-1e6)
  })

  it('covers nothing when every corner is behind the camera', () => {
    expect(projectedCover(inFront.map(([x, y]): ClipCorner => [x, y, -1]), 100, 100)).toBeNull()
  })
})
