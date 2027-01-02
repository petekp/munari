// The landing law.
//
// Overlapping Surfaces that cross at the same time must not hide each other's page
// copies, and a backdrop-reading Surface must not land over one still waiting below
// it. Each case states the stacking and readiness it starts from.

import { describe, expect, it } from 'vitest'
import { LANDING_WAIT_MS, landingGroupUnready, landingWithheld, projectedCover, type ClipCorner, type LandingCandidate, type LandingRect } from '@munari/core'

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

  it('matches the largest feasible subset across overlapping groups, backdrop reads, cycles, and chains', () => {
    const box = { left: 0, top: 0, right: 100, bottom: 100 }
    const rectOverlap = (a: LandingRect | null, b: LandingRect | null) =>
      Boolean(a && b && Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top))
    const oracle = (candidates: readonly LandingCandidate[], above: (a: number, b: number) => boolean, maxWaitMs: number) => {
      const n = candidates.length
      const feasible = (mask: number) => {
        for (let i = 0; i < n; i++) {
          if (!(mask & (1 << i))) continue
          const c = candidates[i]!
          if (!c.canLand) return false
          const members = c.group === undefined ? [i] : candidates.map((m, k) => (m.group === c.group ? k : -1)).filter((k) => k >= 0)
          if (members.some((k) => !(mask & (1 << k)))) return false
          if (!members.every((k) => candidates[k]!.waitedMs < maxWaitMs)) continue
          for (let j = 0; j < n; j++) {
            if (j === i || (mask & (1 << j))) continue
            const w = candidates[j]!
            if ((above(j, i) && rectOverlap(c.cover, w.pageBox)) || (above(i, j) && c.readsBackdrop && rectOverlap(c.cover, w.cover))) {
              return false
            }
          }
        }
        return true
      }
      let union = 0
      for (let mask = 0; mask < (1 << n); mask++) {
        if (feasible(mask)) union |= mask
      }
      return candidates.map((c, i) => c.canLand && !(union & (1 << i)))
    }

    let cases = 0
    for (const maskReady of [0, 1, 2, 3, 4, 5, 6, 7]) {
      for (const maskBackdrop of [0, 1, 2, 5, 7]) {
        for (const maskExpired of [0, 1, 2, 4]) {
          for (const g of [undefined, 1] as const) {
            const cands: LandingCandidate[] = [0, 1, 2].map((i) => ({
              cover: box,
              pageBox: box,
              canLand: Boolean(maskReady & (1 << i)),
              readsBackdrop: Boolean(maskBackdrop & (1 << i)),
              waitedMs: maskExpired & (1 << i) ? LANDING_WAIT_MS : 0,
              group: i < 2 ? g : undefined,
            }))
            // Includes a cyclic `above` relation (0 > 1 > 2 > 0) to prove queue termination.
            const cycleAbove = (a: number, b: number) => (a + 1) % 3 === b
            expect(landingWithheld(cands, cycleAbove, LANDING_WAIT_MS)).toEqual(oracle(cands, cycleAbove, LANDING_WAIT_MS))
            cases += 1
          }
        }
      }
    }
    expect(cases).toBe(320)

    // 4-candidate chain where only the final node cannot land.
    const chain: LandingCandidate[] = [0, 1, 2, 3].map((i) => ({
      cover: { left: i * 50, top: 0, right: i * 50 + 80, bottom: 80 },
      pageBox: { left: i * 50, top: 0, right: i * 50 + 80, bottom: 80 },
      canLand: i < 3,
      readsBackdrop: false,
      waitedMs: 0,
    }))
    const incAbove = (a: number, b: number) => a > b
    expect(landingWithheld(chain, incAbove, LANDING_WAIT_MS)).toEqual(oracle(chain, incAbove, LANDING_WAIT_MS))
    expect(landingWithheld(chain, incAbove, LANDING_WAIT_MS)).toEqual([true, true, true, false])
  })
})
