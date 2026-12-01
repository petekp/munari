import { describe, expect, it } from 'vitest'
import { judgeSheetFreshness, MIN_SWATCH_SHARE, SHEET_AT_REST_PCT } from './sheetFreshness.mjs'

type Row = { pageFrame: number | null; pct: number; swatch: number }
const row = (pageFrame: number | null, pct: number, swatch: number): Row => ({ pageFrame, pct, swatch })

const TAKEOVER = 20
const WINDOW_PIXELS = 10000
const pageWindow = [row(21, 98, WINDOW_PIXELS), row(22, 98, WINDOW_PIXELS), row(23, 98, WINDOW_PIXELS)]
const sheet = (swatchAtRest: number) => [
  row(10, 58, 0),
  row(11, 73, 1100),
  row(12, 92, 7000),
  row(13, 97, swatchAtRest),
  row(14, 98, swatchAtRest),
  row(15, 98, swatchAtRest),
]
const firstRow = (rows: Row[]): Row => {
  const first = rows[0]
  if (!first) throw new Error('the test gave no recorded images')
  return first
}
const judge = (rows: Row[], takeoverFrame: number | null = TAKEOVER) => judgeSheetFreshness(rows, firstRow(rows), takeoverFrame)

describe('judgeSheetFreshness', () => {
  it('accepts a sheet that shows the swatch once it covers the desk', () => {
    const verdict = judge([...sheet(9700), ...pageWindow])
    expect(verdict).toMatchObject({ state: 'fresh', windowPixels: WINDOW_PIXELS, judged: 3, missing: 0 })
  })

  it('rejects a sheet whose picture lacks the swatch', () => {
    const verdict = judge([...sheet(0), ...pageWindow])
    expect(verdict).toMatchObject({ state: 'stale', judged: 3, missing: 3, leastSheetPixels: 0 })
  })

  it('rejects a sheet that loses the swatch in one settled image', () => {
    const rows = sheet(9700)
    rows[4] = row(14, 98, 0)
    expect(judge([...rows, ...pageWindow])).toMatchObject({ state: 'stale', missing: 1 })
  })

  it('judges the share against the page window, not a fixed count', () => {
    const half = WINDOW_PIXELS * MIN_SWATCH_SHARE
    expect(judge([...sheet(half), ...pageWindow]).state).toBe('fresh')
    expect(judge([...sheet(half - 1), ...pageWindow]).state).toBe('stale')
  })

  it('ignores sheet images before the sheet covers the desk', () => {
    const rows = sheet(9700)
    rows[2] = row(12, SHEET_AT_REST_PCT - 1, 0)
    expect(judge([...rows, ...pageWindow]).state).toBe('fresh')
  })

  it('leaves the verdict unverified when no sheet image covers the desk before takeover', () => {
    const stale = sheet(0).slice(0, 3)
    expect(judge([...stale, ...pageWindow])).toMatchObject({ state: 'unverified' })
  })

  it('leaves the verdict unverified without a page window image to compare against', () => {
    expect(judge(sheet(9700))).toMatchObject({ state: 'unverified' })
  })

  it('leaves the verdict unverified when the takeover was not observed', () => {
    expect(judge([...sheet(9700), ...pageWindow], null)).toMatchObject({ state: 'unverified' })
  })

  it('leaves the verdict unverified when the page window shows no swatch', () => {
    const blank = [row(21, 98, 0), row(22, 98, 0)]
    expect(judge([...sheet(9700), ...blank])).toMatchObject({ state: 'unverified' })
  })

  it('skips images whose page frame was unreadable', () => {
    const rows = sheet(0)
    rows[3] = row(null, 97, 9700)
    expect(judge([...rows, ...pageWindow])).toMatchObject({ state: 'stale', judged: 2, missing: 2 })
  })
})
