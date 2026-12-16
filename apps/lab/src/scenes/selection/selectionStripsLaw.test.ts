import { describe, expect, it } from 'vitest'
import { fitLineBudget, selectionLines, stripsFor, type Box } from './selectionStripsLaw'

const LINE_PITCH = 34
const GLYPH_HEIGHT = 25

function paragraphLines(count: number, widths: readonly number[]): Box[] {
  return Array.from({ length: count }, (_, i) => ({ left: 32, top: 90 + i * LINE_PITCH, width: widths[i % widths.length] ?? 400, height: GLYPH_HEIGHT }))
}

function covers(outer: Box, inner: Box): boolean {
  return outer.left <= inner.left && outer.top <= inner.top &&
    outer.left + outer.width >= inner.left + inner.width && outer.top + outer.height >= inner.top + inner.height
}

describe('selectionStripsLaw', () => {
  it('keeps apart fragments of one line that do not touch', () => {
    const lines = selectionLines([
      { left: 32, top: 90, width: 100, height: 25 },
      { left: 260, top: 90, width: 80, height: 25 },
    ])
    expect(lines).toHaveLength(2)
  })

  it('joins fragments that share a line and keeps separate lines apart', () => {
    const lines = selectionLines([
      { left: 200, top: 124, width: 120, height: 25 },
      { left: 32, top: 90, width: 300, height: 25 },
      { left: 32, top: 124.5, width: 168.4, height: 24 },
    ])
    expect(lines).toEqual([
      { left: 32, top: 90, width: 300, height: 25 },
      { left: 32, top: 124, width: 288, height: 25 },
    ])
  })

  it('joins a line whose touching fragments sit at slightly different heights, whatever their order', () => {
    const lines = selectionLines([
      { left: 32, top: 124.5, width: 100, height: 24 },
      { left: 132, top: 125, width: 100, height: 24 },
      { left: 232, top: 124, width: 100, height: 24 },
    ])
    expect(lines).toEqual([{ left: 32, top: 124, width: 300, height: 25 }])
  })

  it('leaves a selection within the budget one strip per line', () => {
    const lines = paragraphLines(12, [430, 455, 380])
    expect(fitLineBudget(lines, 32)).toEqual(lines)
  })

  it('fits a selection past the budget without uncovering any selected line', () => {
    const lines = paragraphLines(40, [430, 455, 380, 120])
    const fitted = fitLineBudget(lines, 32)
    expect(fitted).toHaveLength(32)
    for (const line of lines) expect(fitted.some((box) => covers(box, line))).toBe(true)
  })

  it('never joins the first or last line, which can hold unselected words', () => {
    const lines = [
      { left: 300, top: 90, width: 132, height: GLYPH_HEIGHT },
      ...paragraphLines(6, [430]).slice(1, 5),
      { left: 32, top: 90 + 5 * LINE_PITCH, width: 60, height: GLYPH_HEIGHT },
    ]
    const fitted = fitLineBudget(lines, 3)
    expect(fitted).toHaveLength(3)
    expect(fitted[0]).toEqual(lines[0])
    expect(fitted[2]).toEqual(lines[5])
  })

  it('joins the pair of lines that adds the least area first', () => {
    const lines = paragraphLines(5, [430, 400, 380, 120, 430])
    expect(fitLineBudget(lines, 4)).toEqual([
      lines[0],
      { left: 32, top: 90 + LINE_PITCH, width: 400, height: LINE_PITCH + GLYPH_HEIGHT },
      lines[3],
      lines[4],
    ])
  })

  it('pads fragments of one line by the same amount above and below, and by half the gap between them', () => {
    const strips = stripsFor([
      { left: 32, top: 90, width: 100, height: 25 },
      { left: 134, top: 90, width: 100, height: 25 },
    ], 2)
    expect(strips).toEqual([
      { left: 30, top: 88, width: 103, height: 29 },
      { left: 133, top: 88, width: 103, height: 29 },
    ])
  })

  it('pads each strip by no more than half the gap to its neighbours', () => {
    const strips = stripsFor([
      { left: 10, top: 0, width: 100, height: 20 },
      { left: 10, top: 20, width: 80, height: 20 },
      { left: 10, top: 42, width: 60, height: 20 },
      { left: 10, top: 80, width: 50, height: 20 },
    ], 2)
    expect(strips).toEqual([
      { left: 8, top: -2, width: 104, height: 22 },
      { left: 8, top: 20, width: 84, height: 21 },
      { left: 8, top: 41, width: 64, height: 23 },
      { left: 8, top: 78, width: 54, height: 24 },
    ])
  })
})
