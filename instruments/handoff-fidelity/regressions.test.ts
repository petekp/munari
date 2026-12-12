import { describe, expect, it } from 'vitest'
import { describeRegression, findRegressions, mergeBaseline } from './regressions.ts'
import { REPORT_FORMAT, type Report, type ReportRow, type Verdict } from './report.ts'

const row = (name: string, pixels: readonly number[], error?: string): ReportRow => ({
  name,
  entry: 'root',
  engine: 'native',
  steps: ['step'],
  captureStorage: 'gpu',
  ...(error ? { error } : { handoffs: pixels.map((value, index) => ({ label: `step ${index % 2 ? 'scene-to-page' : 'page-to-scene'}`, worst: { pixels: value, maxDelta: value ? 255 : 0, interior: value } })) }),
})
const report = (rows: readonly ReportRow[], fault: string | null = null, verdict: Verdict = 'pixels'): Report => ({ format: REPORT_FORMAT, fault, verdict, window: 6, browser: 'Chrome', adapter: null, rows })

describe('findRegressions', () => {
  it('lists a handoff that passed before and fails now, in a row the change did not target', () => {
    const before = report([row('fixture/root/whole', [0, 0]), row('fixture/root/offset-half', [0, 0])])
    const now = report([row('fixture/root/whole', [0, 0]), row('fixture/root/offset-half', [0, 680])])
    expect(findRegressions(before, now)).toEqual({
      regressions: [{ where: 'fixture/root/offset-half #2 step scene-to-page', failure: 'pixels', pixels: 680, maxDelta: 255 }],
      compared: 4,
      unmatched: [],
    })
  })

  it('does not list a handoff that already failed', () => {
    expect(findRegressions(report([row('a', [12, 0])]), report([row('a', [30, 0])])).regressions).toEqual([])
  })

  it('lists only recordings that stopped recording under the recording verdict, whatever their pixels', () => {
    const before = report([row('a', [0, 0]), row('b', [0, 0])], null, 'recording')
    const now = report([row('a', [0, 680]), row('b', [], 'timeout')], null, 'recording')
    expect(findRegressions(before, now).regressions).toEqual([{ where: 'b recording', failure: 'unrecorded', pixels: null, maxDelta: null }])
  })

  it('refuses to compare a run with an earlier report of the other verdict', () => {
    expect(() => findRegressions(report([row('a', [0])]), report([row('a', [0])], null, 'recording'))).toThrow(/verdict was pixels/)
  })

  it('lists a recording that now fails to record', () => {
    expect(findRegressions(report([row('a', [0, 5])]), report([row('a', [], 'timeout')])).regressions).toEqual([{ where: 'a recording', failure: 'unrecorded', pixels: null, maxDelta: null }])
  })

  it('lists a handoff that passed before and is missing now', () => {
    expect(findRegressions(report([row('a', [0, 0])]), report([row('a', [0])])).regressions).toEqual([{ where: 'a #2 step scene-to-page', failure: 'missing', pixels: null, maxDelta: null }])
  })

  it('lists a selection step that passed before and now shows no selection to except, saying so', () => {
    const selection = (highlightPixels: number) => report([{ name: 'a', entry: 'root', engine: 'snapdom', steps: ['selection'], captureStorage: 'gpu', handoffs: [{ label: 'selection page-to-scene', worst: { pixels: 0, maxDelta: 0, interior: 0 }, highlightPixels }] }])
    const [regression] = findRegressions(selection(2115), selection(0)).regressions
    expect(regression?.failure).toBe('no-selection')
    expect(regression && describeRegression(regression)).toMatch(/showed no selection/)
  })

  it('lists a lift that stopped before and now runs on, saying so', () => {
    const lift = (measured: number) => report([{ name: 'a', entry: 'root', engine: 'native', steps: ['plain'], captureStorage: 'gpu', handoffs: [{ label: 'plain page-to-scene', worst: { pixels: 0, maxDelta: 0, interior: 0 }, stop: { expected: 3.42, measured, tolerance: 1.71 } }] }])
    const [regression] = findRegressions(lift(3.4), lift(6.8)).regressions
    expect(regression?.failure).toBe('stop')
    expect(regression && describeRegression(regression)).toMatch(/did not stop/)
  })

  it('names the run-on, not the pixels, when an allowance accepts the pixels', () => {
    const landing = (measured: number) => report([{ name: 'a', entry: 'root', engine: 'native', steps: ['plain'], captureStorage: 'gpu', handoffs: [{ label: 'plain scene-to-page', worst: { pixels: 4, maxDelta: 2, interior: 0 }, maxDelta: 2, allowance: { step: 'plain', pixels: 4, levels: 2, decision: 106 }, runOn: [{ expected: 3.42, measured, tolerance: 1.71 }] }] }])
    expect(findRegressions(landing(3.4), landing(0)).regressions[0]?.failure).toBe('run-on')
  })

  it('lists a landing that ran on before and now holds its pose, saying so', () => {
    const landing = (measured: number) => report([{ name: 'a', entry: 'root', engine: 'native', steps: ['plain'], captureStorage: 'gpu', handoffs: [{ label: 'plain scene-to-page', worst: { pixels: 0, maxDelta: 0, interior: 0 }, runOn: [{ expected: 3.42, measured, tolerance: 1.71 }] }] }])
    const [regression] = findRegressions(landing(3.4), landing(0)).regressions
    expect(regression?.failure).toBe('run-on')
    expect(regression && describeRegression(regression)).toMatch(/did not run on/)
  })

  it('names recordings the earlier report lacks', () => {
    expect(findRegressions(report([row('a', [0])]), report([row('b', [9])])).unmatched).toEqual(['b'])
  })

  it('refuses an earlier report recorded under a fault', () => {
    expect(() => findRegressions(report([row('a', [0])], 'half-pixel'), report([row('a', [0])]))).toThrow(/under fault half-pixel/)
  })
})

describe('mergeBaseline', () => {
  it('keeps a regressed handoff at its passing entry and records the others', () => {
    const baseline = report([row('a', [5, 0]), row('b', [7, 0])])
    const merged = mergeBaseline(baseline, report([row('a', [0, 680]), row('b', [0, 0]), row('c', [3])]))
    expect(findRegressions(merged, report([row('a', [0, 680])])).regressions).toHaveLength(1)
    expect(merged.rows.map((each) => [each.name, each.handoffs?.map((handoff) => handoff.worst.pixels)])).toEqual([['a', [0, 0]], ['b', [0, 0]], ['c', [3]]])
  })

  it('keeps the earlier recording whole when the run could not record it', () => {
    const merged = mergeBaseline(report([row('a', [0, 0])]), report([row('a', [], 'timeout')]))
    expect(merged.rows[0]?.handoffs?.map((handoff) => handoff.worst.pixels)).toEqual([0, 0])
  })
})
