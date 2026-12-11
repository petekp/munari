import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { REPORT_FORMAT, type Report, type ReportRow, type Verdict } from './report.ts'
import { ReportFormatError, baselineFor, listRegressions, readReport } from './regressionReport.mjs'

const row = (pixels: number): ReportRow => ({ name: 'fixture/root/whole', entry: 'root', engine: 'native', steps: ['plain'], captureStorage: 'gpu', handoffs: [{ label: 'plain page-to-scene', worst: { pixels, maxDelta: pixels ? 255 : 0, interior: pixels } }] })
const report = (pixels: number, verdict: Verdict = 'pixels'): Report => ({ format: REPORT_FORMAT, fault: null, verdict, window: 6, browser: 'Chrome', adapter: null, skipped: [], rows: [row(pixels)] })
const olderShape = { fault: null, window: 6, rows: [{ name: 'fixture/root/whole', entry: 'root', engine: 'native', steps: ['plain'], handoffs: [{ label: 'plain page-to-scene', results: [{ pixels: 0 }] }] }] }

const roots: string[] = []
const checkout = () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'handoff-fidelity-checkout-'))
  roots.push(root)
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(baselineFor(root, 'pixels'), { force: true })
    rmSync(baselineFor(root, 'recording'), { force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

describe('the regression baseline', () => {
  it('discards a baseline of an older shape and starts a new one from this run', () => {
    const root = checkout()
    listRegressions(report(0), { root, previous: null })
    writeFileSync(baselineFor(root, 'pixels'), JSON.stringify(olderShape))
    expect(listRegressions(report(680), { root, previous: undefined })).toBe(0)
    expect(JSON.parse(readFileSync(baselineFor(root, 'pixels'), 'utf8'))).toEqual(report(680))
  })

  it('still lists a regression against a baseline of the current format', () => {
    const root = checkout()
    listRegressions(report(0), { root, previous: null })
    expect(listRegressions(report(680), { root, previous: undefined })).toBe(1)
  })

  it('keeps a software-adapter run out of the pixel baseline', () => {
    const root = checkout()
    listRegressions(report(0), { root, previous: null })
    expect(listRegressions(report(680, 'recording'), { root, previous: undefined })).toBe(0)
    expect(listRegressions(report(680), { root, previous: undefined })).toBe(1)
  })

  it('refuses a named earlier report of another format', () => {
    const file = path.join(checkout(), 'report.json')
    writeFileSync(file, JSON.stringify(olderShape))
    expect(() => readReport(file)).toThrow(ReportFormatError)
  })
})
