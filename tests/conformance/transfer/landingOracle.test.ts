// Landing admission exhaustive oracle.
//
// Compares `landingWithheld` (@munari/core, decisions.md #111) against an
// independent declarative subset-union oracle across all 3-candidate full-overlap
// graphs (including 3-cycles), asymmetric cover/pageBox graphs, and seeded
// 4-candidate graphs with permutation invariance, monotonicity, and
// already-landed removal idempotence checks.

import { describe, expect, it } from 'vitest'
import { landingWithheld, type LandingAbove, type LandingCandidate, type LandingRect } from '@munari/core'

const WAIT = 500
const BOX_A: LandingRect = { left: 0, top: 0, right: 100, bottom: 100 }
const BOX_B: LandingRect = { left: 200, top: 0, right: 300, bottom: 100 }
const BOX_AB: LandingRect = { left: 50, top: 0, right: 250, bottom: 100 }

function overlaps(a: LandingRect | null, b: LandingRect | null): boolean {
  if (!a || !b) return false
  return Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top)
}

function groupMembers(candidates: readonly LandingCandidate[], i: number): number[] {
  const group = candidates[i]?.group
  if (group === undefined) return [i]
  const members: number[] = []
  for (let k = 0; k < candidates.length; k++) {
    if (candidates[k]?.group === group) members.push(k)
  }
  return members
}

/**
 * Declarative feasibility predicate for subset `mask`:
 * - every member can land;
 * - every group is indivisible;
 * - every member whose group is under `maxWaitMs` is unblocked by all candidates outside `mask`.
 */
function isFeasibleSubset(
  mask: number,
  candidates: readonly LandingCandidate[],
  above: LandingAbove,
  maxWaitMs: number,
): boolean {
  const n = candidates.length
  for (let i = 0; i < n; i++) {
    if ((mask & (1 << i)) === 0) continue
    const lander = candidates[i]!
    if (!lander.canLand) return false
    const members = groupMembers(candidates, i)
    for (const k of members) {
      if ((mask & (1 << k)) === 0) return false
    }
    const underBound = members.every(k => candidates[k]!.waitedMs < maxWaitMs)
    if (!underBound) continue
    for (let j = 0; j < n; j++) {
      if (j === i || (mask & (1 << j)) !== 0) continue
      const waiting = candidates[j]!
      if (above(j, i) && overlaps(lander.cover, waiting.pageBox)) return false
      if (above(i, j) && lander.readsBackdrop && overlaps(lander.cover, waiting.cover)) return false
    }
  }
  return true
}

function oracleWithheld(
  candidates: readonly LandingCandidate[],
  above: LandingAbove,
  maxWaitMs: number,
): boolean[] {
  const n = candidates.length
  const limit = 1 << n
  let greatestMask = 0
  for (let mask = 0; mask < limit; mask++) {
    if (isFeasibleSubset(mask, candidates, above, maxWaitMs)) greatestMask |= mask
  }
  // Union closure: the union of all feasible subsets must itself be feasible.
  if (!isFeasibleSubset(greatestMask, candidates, above, maxWaitMs)) {
    throw new Error(`Union of feasible subsets is not feasible for mask=${greatestMask}`)
  }
  return candidates.map((c, i) => c.canLand && (greatestMask & (1 << i)) === 0)
}

function relationMatrix(n: number, pairCode: number): boolean[][] {
  const mat = Array.from({ length: n }, () => Array.from({ length: n }, () => false))
  let code = pairCode
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const r = code % 3
      code = Math.floor(code / 3)
      if (r === 1) mat[i]![j] = true
      else if (r === 2) mat[j]![i] = true
    }
  }
  return mat
}

function hasCycle3(mat: boolean[][]): boolean {
  const c012 = mat[0]![1]! && mat[1]![2]! && mat[2]![0]!
  const c021 = mat[0]![2]! && mat[2]![1]! && mat[1]![0]!
  return c012 || c021
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const PARTITIONS_3: readonly (readonly (number | undefined)[])[] = [
  [undefined, undefined, undefined],
  [0, 0, undefined],
  [0, undefined, 0],
  [undefined, 0, 0],
  [0, 0, 0],
]

describe('landingWithheld exhaustive oracle', () => {
  it('matches the greatest feasible subset across all 69,120 full-overlap 3-candidate cases', () => {
    let checked = 0
    let cyclicChecked = 0
    let cyclicWithheld = 0
    for (let rel = 0; rel < 27; rel++) {
      const mat = relationMatrix(3, rel)
      const above: LandingAbove = (i, j) => mat[i]![j]!
      const isCyclic = hasCycle3(mat)
      for (const partition of PARTITIONS_3) {
        for (let landBits = 0; landBits < 8; landBits++) {
          for (let backdropBits = 0; backdropBits < 8; backdropBits++) {
            for (let waitBits = 0; waitBits < 8; waitBits++) {
              const candidates: LandingCandidate[] = [0, 1, 2].map(i => ({
                canLand: (landBits & (1 << i)) !== 0,
                readsBackdrop: (backdropBits & (1 << i)) !== 0,
                cover: BOX_A,
                pageBox: BOX_A,
                waitedMs: (waitBits & (1 << i)) !== 0 ? WAIT : 0,
                group: partition[i],
              }))
              const actual = landingWithheld(candidates, above, WAIT)
              const expected = oracleWithheld(candidates, above, WAIT)
              expect(actual).toEqual(expected)
              checked += 1
              if (isCyclic) {
                cyclicChecked += 1
                if (actual.some(Boolean)) cyclicWithheld += 1
              }
            }
          }
        }
      }
    }
    expect(checked).toBe(69_120)
    expect(cyclicChecked).toBeGreaterThan(0)
    expect(cyclicWithheld).toBeGreaterThan(0)
  })

  it('matches the oracle across asymmetric cover/pageBox geometries on 3 candidates', () => {
    const rects: readonly (LandingRect | null)[] = [null, BOX_A, BOX_B, BOX_AB]
    const stackingCases = [
      relationMatrix(3, 1 + 3 * 1 + 9 * 2), // 0>1, 1>2, 2>0 cycle
      relationMatrix(3, 1 + 3 * 1 + 9 * 1), // chain
      relationMatrix(3, 2 + 3 * 1 + 9 * 1), // mixed
    ]
    let checked = 0
    for (const mat of stackingCases) {
      const above: LandingAbove = (i, j) => mat[i]![j]!
      for (const partition of [PARTITIONS_3[0]!, PARTITIONS_3[1]!]) {
        for (let coverIdx = 0; coverIdx < 64; coverIdx++) {
          const c0 = rects[coverIdx & 3]!
          const c1 = rects[(coverIdx >> 2) & 3]!
          const c2 = rects[(coverIdx >> 4) & 3]!
          for (const pageIdx of [0, 1, 2, 13, 27, 42, 63]) {
            const p0 = rects[pageIdx & 3]!
            const p1 = rects[(pageIdx >> 2) & 3]!
            const p2 = rects[(pageIdx >> 4) & 3]!
            const candidates: LandingCandidate[] = [
              { canLand: true, readsBackdrop: false, cover: c0, pageBox: p0, waitedMs: 0, group: partition[0] },
              { canLand: false, readsBackdrop: true, cover: c1, pageBox: p1, waitedMs: 0, group: partition[1] },
              { canLand: true, readsBackdrop: true, cover: c2, pageBox: p2, waitedMs: 0, group: partition[2] },
            ]
            expect(landingWithheld(candidates, above, WAIT)).toEqual(oracleWithheld(candidates, above, WAIT))
            checked += 1
          }
        }
      }
    }
    expect(checked).toBe(3 * 2 * 64 * 7)
  })

  it('satisfies oracle equality, permutation invariance, monotonicity, and removal idempotence on 4 candidates', () => {
    const rng = mulberry32(0x1a2b3c4d)
    const rects: readonly (LandingRect | null)[] = [null, BOX_A, BOX_B, BOX_AB]
    const groupSchemes: readonly (readonly (number | undefined)[])[] = [
      [undefined, undefined, undefined, undefined],
      [0, 0, 1, 1],
      [0, 0, 0, undefined],
      [0, 0, 0, 0],
    ]
    const perms: readonly (readonly number[])[] = [
      [3, 2, 1, 0],
      [1, 3, 0, 2],
      [2, 0, 3, 1],
    ]
    let checked = 0

    for (let trial = 0; trial < 1000; trial++) {
      const mat = Array.from({ length: 4 }, (_, i) =>
        Array.from({ length: 4 }, (_, j) => (i === j ? false : rng() < 0.5)),
      )
      // Guarantee explicit 4-cycles in the first 50 trials.
      if (trial < 50) {
        mat[0]![1] = true
        mat[1]![2] = true
        mat[2]![3] = true
        mat[3]![0] = true
        mat[1]![0] = false
        mat[2]![1] = false
        mat[3]![2] = false
        mat[0]![3] = false
      }
      const scheme = groupSchemes[trial % groupSchemes.length]!
      const candidates: LandingCandidate[] = [0, 1, 2, 3].map(i => ({
        canLand: rng() < 0.65,
        readsBackdrop: rng() < 0.4,
        cover: rects[Math.floor(rng() * rects.length)]!,
        pageBox: rects[Math.floor(rng() * rects.length)]!,
        waitedMs: rng() < 0.25 ? WAIT : 0,
        group: scheme[i],
      }))
      const above: LandingAbove = (i, j) => mat[i]![j]!
      const actual = landingWithheld(candidates, above, WAIT)
      const expected = oracleWithheld(candidates, above, WAIT)
      expect(actual).toEqual(expected)

      // Permutation invariance.
      const perm = perms[trial % perms.length]!
      const permuted = perm.map(idx => candidates[idx]!)
      const permutedAbove: LandingAbove = (i, j) => mat[perm[i]!]![perm[j]!]!
      expect(landingWithheld(permuted, permutedAbove, WAIT)).toEqual(perm.map(idx => actual[idx]!))

      // Monotonicity: making a candidate ready or expiring its wait never withholds a previously landing candidate.
      const landsBefore = candidates.map((c, i) => c.canLand && !actual[i])
      const flipIdx = trial % 4
      const upgraded = candidates.map((c, i) =>
        i === flipIdx ? { ...c, canLand: true, waitedMs: WAIT } : c,
      )
      const afterUpgrade = landingWithheld(upgraded, above, WAIT)
      for (let i = 0; i < 4; i++) {
        if (landsBefore[i]) expect(afterUpgrade[i]).toBe(false)
      }

      // Already-landed removal idempotence: removing candidates that landed keeps every remaining ready candidate withheld.
      const survivors: number[] = []
      for (let i = 0; i < 4; i++) {
        if (!landsBefore[i]) survivors.push(i)
      }
      if (survivors.length > 0) {
        const sub = survivors.map(idx => candidates[idx]!)
        const subAbove: LandingAbove = (i, j) => mat[survivors[i]!]![survivors[j]!]!
        const subActual = landingWithheld(sub, subAbove, WAIT)
        survivors.forEach((origIdx, subIdx) => {
          expect(subActual[subIdx]).toBe(actual[origIdx])
        })
      }
      checked += 1
    }
    expect(checked).toBe(1000)
  })
})
