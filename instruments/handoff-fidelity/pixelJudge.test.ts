import { describe, expect, it } from 'vitest'
import type { ExceptionRuleName } from './exceptionRules.ts'
import { judgeFrame, type FrameInput, type FrameTally } from './pixelJudge.ts'

const WHITE = [255, 255, 255]
const INK = [20, 20, 20]
const HIGHLIGHT = [180, 210, 255]
const MOVED = [120, 120, 120]
const rgba = (...colors: readonly (readonly number[])[]) => new Uint8ClampedArray(colors.flatMap((color) => [...color, 255]))
const shade = (color: readonly number[]) => color.map((channel) => channel - 1)
const none = (count: number) => new Uint8Array(count)
const mask = (...bits: readonly number[]) => Uint8Array.from(bits)
const rule = (name: ExceptionRuleName, ...levels: readonly number[]) => ({ name, levels: Uint8Array.from(levels) })
const ruleTally = (tally: FrameTally, name: ExceptionRuleName) => tally.byRule[name] ?? { excepted: -1, failing: -1 }

function frame(input: Partial<FrameInput> & Pick<FrameInput, 'base' | 'pixels'>): FrameInput {
  const count = input.base.length / 4
  return { selected: null, unselected: null, landing: false, skip: none(count), rules: [], ...input }
}

describe('judgeFrame', () => {
  it('counts every differing pixel at any channel delta', () => {
    const tally = judgeFrame(frame({ base: rgba(WHITE, WHITE, INK), pixels: rgba(shade(WHITE), WHITE, MOVED) }))
    expect([tally.pixels, tally.maxDelta, tally.interior, [...tally.failing]]).toEqual([2, 100, 2, [1, 0, 1]])
  })

  it('excepts one shade only on the corner ramp or after a focused field, and counts a larger delta there', () => {
    const tally = judgeFrame(frame({
      base: rgba(WHITE, WHITE, WHITE, INK),
      pixels: rgba(shade(WHITE), shade(WHITE), shade(WHITE), MOVED),
      rules: [rule('ramp', 1, 0, 0, 1), rule('caret', 0, 1, 0, 0)],
    }))
    expect([ruleTally(tally, 'ramp').excepted, ruleTally(tally, 'caret').excepted, tally.pixels, ruleTally(tally, 'ramp').failing, tally.interior]).toEqual([1, 1, 2, 1, 1])
  })

  it('counts interior pixels as the failing pixels on neither the ramp nor the content after a field, where the two overlap', () => {
    const tally = judgeFrame(frame({
      base: rgba(INK, INK, INK, INK),
      pixels: rgba(MOVED, MOVED, MOVED, MOVED),
      rules: [rule('ramp', 1, 1, 0, 0), rule('caret', 0, 1, 1, 0)],
    }))
    expect([tally.pixels, ruleTally(tally, 'ramp').failing, ruleTally(tally, 'caret').failing, tally.interior]).toEqual([4, 2, 2, 1])
  })

  it('credits an excepted pixel to the first rule in the input whose mask accepts it', () => {
    const overlapping = (rules: FrameInput['rules']) => judgeFrame(frame({ base: rgba(INK), pixels: rgba(shade(INK)), rules }))
    const rampFirst = overlapping([rule('ramp', 1), rule('caret', 1)])
    const caretFirst = overlapping([rule('caret', 1), rule('ramp', 1)])
    expect([ruleTally(rampFirst, 'ramp').excepted, ruleTally(rampFirst, 'caret').excepted]).toEqual([1, 0])
    expect([ruleTally(caretFirst, 'ramp').excepted, ruleTally(caretFirst, 'caret').excepted]).toEqual([0, 1])
  })

  it('excepts up to edgeLevels per channel on a selected line\'s edge column and counts a larger delta there or any delta off it', () => {
    const levels = (color: readonly number[], by: number) => color.map((channel) => channel - by)
    const tally = judgeFrame(frame({
      base: rgba(HIGHLIGHT, HIGHLIGHT, HIGHLIGHT),
      pixels: rgba(levels(HIGHLIGHT, 4), levels(HIGHLIGHT, 5), levels(HIGHLIGHT, 2)),
      rules: [rule('edge', 4, 4, 0)],
    }))
    expect([ruleTally(tally, 'edge').excepted, tally.pixels, ruleTally(tally, 'edge').failing, tally.interior, [...tally.failing]]).toEqual([1, 2, 1, 1, [0, 1, 1]])
  })

  it('excepts one shade on a scaled image and counts two levels there or one level off it', () => {
    const tally = judgeFrame(frame({
      base: rgba(INK, INK, INK),
      pixels: rgba(shade(INK), shade(shade(INK)), shade(INK)),
      rules: [rule('scaled', 1, 1, 0)],
    }))
    expect([ruleTally(tally, 'scaled').excepted, tally.pixels, ruleTally(tally, 'scaled').failing, tally.interior, [...tally.failing]]).toEqual([1, 2, 1, 1, [0, 1, 1]])
  })

  it('excepts two levels on rotated or scaled content and counts three levels there or one level off it', () => {
    const tally = judgeFrame(frame({
      base: rgba(INK, INK, INK),
      pixels: rgba(INK.map((channel) => channel - 2), INK.map((channel) => channel - 3), shade(INK)),
      rules: [rule('transformed', 2, 2, 0)],
    }))
    expect([ruleTally(tally, 'transformed').excepted, tally.pixels, ruleTally(tally, 'transformed').failing, tally.interior, [...tally.failing]]).toEqual([1, 2, 1, 1, [0, 1, 1]])
  })

  it('excepts up to the levels moving content allows and counts one more level there or one level off it', () => {
    const tally = judgeFrame(frame({
      base: rgba(INK, INK, INK),
      pixels: rgba(INK.map((channel) => channel - 6), INK.map((channel) => channel - 7), shade(INK)),
      rules: [rule('motion', 6, 6, 0)],
    }))
    expect([ruleTally(tally, 'motion').excepted, tally.pixels, ruleTally(tally, 'motion').failing, tally.interior, [...tally.failing]]).toEqual([1, 2, 1, 1, [0, 1, 1]])
  })

  it('excepts a lift that shows the page without the selection over a reference that shows it', () => {
    const tally = judgeFrame(frame({ base: rgba(HIGHLIGHT), pixels: rgba(WHITE), selected: rgba(HIGHLIGHT), unselected: rgba(WHITE) }))
    expect([tally.excepted, tally.pixels]).toEqual([1, 0])
  })

  it('excepts a landing on the page with the selection over a copy that matches the page without it', () => {
    const tally = judgeFrame(frame({ base: rgba(WHITE), pixels: rgba(HIGHLIGHT), selected: rgba(HIGHLIGHT), unselected: rgba(WHITE), landing: true }))
    expect([tally.excepted, tally.pixels]).toEqual([1, 0])
  })

  it('fails a landing whose copy differs from the page without the selection on the highlight', () => {
    const tally = judgeFrame(frame({ base: rgba(MOVED), pixels: rgba(HIGHLIGHT), selected: rgba(HIGHLIGHT), unselected: rgba(WHITE), landing: true }))
    expect([tally.excepted, tally.pixels]).toEqual([0, 1])
  })

  it('fails a landing that lost its selection', () => {
    const tally = judgeFrame(frame({ base: rgba(WHITE), pixels: rgba(WHITE), selected: rgba(HIGHLIGHT), unselected: rgba(WHITE), landing: true }))
    expect(tally.pixels).toBe(1)
  })

  it('skips excluded pixels', () => {
    const tally = judgeFrame(frame({ base: rgba(INK), pixels: rgba(MOVED), skip: mask(1) }))
    expect(tally.pixels).toBe(0)
  })

  it('runs serialized, reading no module scope', () => {
    const pixelsOf = new Function('input', `return (${judgeFrame})(input).pixels`)
    expect(pixelsOf(frame({ base: rgba(INK), pixels: rgba(MOVED) }))).toBe(1)
  })
})
