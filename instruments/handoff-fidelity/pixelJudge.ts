// Pixel judge — whether each pixel of a frame recorded after a handoff
// matches the handoff's reference, differs, or is excepted by a named rule.
//
// The law: any differing pixel counts, at any channel delta. An ElementSurface
// copy draws no selection highlight (decisions.md #91). On its pixels a lift may show the page without the
// selection where the reference shows it, and a landing may show the page with
// the selection over a reference copy that matches the page without it. Any
// other difference there counts, such as text that moved in the copy. Beyond
// that, only the rules in exceptionRules.ts except a pixel, the first whose
// mask accepts its delta, in the order the input lists them. Interior pixels,
// the failing pixels covered by no rule, are counted directly, because the
// masks can overlap.
//
// compareFrames.mjs decodes the frames and builds the masks; run.mjs reports
// the tally. judgeFrame runs in the page: it is serialized and reads no module
// scope.

import type { ExceptionRuleName } from './exceptionRules.ts'

/** One rule's mask: the most channel levels it accepts on each pixel of a frame, 0 where it does not cover the pixel. */
export interface RuleMask {
  readonly name: ExceptionRuleName
  readonly levels: Uint8Array
}

/** One recorded frame's pixels and the masks that apply to it, RGBA and one byte per pixel over the same area. */
export interface FrameInput {
  readonly base: ArrayLike<number>
  readonly pixels: ArrayLike<number>
  /** The page with and without the selection, where the copy draws none. */
  readonly selected: ArrayLike<number> | null
  readonly unselected: ArrayLike<number> | null
  readonly landing: boolean
  readonly skip: Uint8Array
  /** The exception rules' masks, in the order the rules are tried. */
  readonly rules: readonly RuleMask[]
}

export interface RuleTally {
  /** Differing pixels the rule accepted. */
  readonly excepted: number
  /** Failing pixels on the rule's mask, accepted by it or not. */
  readonly failing: number
}

export interface FrameTally {
  readonly pixels: number
  readonly maxDelta: number
  /** Pixels of the selection highlight excepted. */
  readonly excepted: number
  /** Each rule's tally, by rule name. */
  readonly byRule: Record<string, RuleTally>
  /** Failing pixels on no rule's mask. */
  readonly interior: number
  /** One byte per pixel: 1 where the pixel fails. */
  readonly failing: Uint8Array
}

export function judgeFrame(input: FrameInput): FrameTally {
  const { base, pixels, selected, unselected, landing, skip, rules } = input
  const same = (a: ArrayLike<number>, b: ArrayLike<number>, i: number) =>
    a[i * 4] === b[i * 4] && a[i * 4 + 1] === b[i * 4 + 1] && a[i * 4 + 2] === b[i * 4 + 2]
  const deltaOf = (a: ArrayLike<number>, b: ArrayLike<number>, i: number) => {
    const o = i * 4
    const channel = (k: number) => Math.abs((a[o + k] ?? 0) - (b[o + k] ?? 0))
    return Math.max(channel(0), channel(1), channel(2))
  }
  const EXCEPTED = -1
  const highlightDelta = (i: number): number => {
    if (!selected || !unselected || same(selected, unselected, i)) return deltaOf(base, pixels, i)
    if (landing) {
      if (!same(pixels, selected, i)) return deltaOf(selected, pixels, i)
      if (same(base, pixels, i)) return 0
      return same(base, unselected, i) ? EXCEPTED : deltaOf(base, pixels, i)
    }
    return same(base, selected, i) && same(pixels, unselected, i) ? EXCEPTED : deltaOf(base, pixels, i)
  }
  const counts = rules.map((rule) => ({ rule, excepted: 0, failing: 0 }))
  const tally = { pixels: 0, maxDelta: 0, excepted: 0, interior: 0, failing: new Uint8Array(skip.length) }
  for (let i = 0; i < skip.length; i++) {
    if (skip[i]) continue
    const delta = highlightDelta(i)
    if (delta === EXCEPTED) {
      tally.excepted++
      continue
    }
    if (delta <= 0) continue
    const accepting = counts.find(({ rule }) => delta <= (rule.levels[i] ?? 0))
    if (accepting) {
      accepting.excepted++
      continue
    }
    tally.pixels++
    tally.maxDelta = Math.max(tally.maxDelta, delta)
    tally.failing[i] = 1
    let covered = false
    for (const count of counts) {
      if (!count.rule.levels[i]) continue
      count.failing++
      covered = true
    }
    if (!covered) tally.interior++
  }
  const byRule: Record<string, RuleTally> = {}
  for (const { rule, excepted, failing } of counts) byRule[rule.name] = { excepted, failing }
  return { ...tally, byRule }
}
