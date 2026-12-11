import { describe, expect, it } from 'vitest'
import { judgeFault } from './faultVerdict.ts'
import { REPORT_FORMAT, type Report, type ReportRow } from './report.ts'

const definition = { entries: ['root'], engines: ['native'], steps: ['selection'], directions: ['page-to-scene'] }
const row = (name: string, pixels: readonly number[]): ReportRow => ({
  name,
  entry: 'root',
  engine: 'native',
  steps: ['plain', 'selection'],
  captureStorage: 'gpu',
  handoffs: pixels.map((value, index) => ({ label: `selection page-to-scene (${index + 1} of ${pixels.length})`, worst: { pixels: value, interior: value } })),
})
const report = (fault: string | null, rows: readonly ReportRow[]): Report => ({ format: REPORT_FORMAT, fault, verdict: 'pixels', window: 6, browser: 'Chrome', adapter: null, rows })

describe('judgeFault', () => {
  it('catches a fault that fails a handoff the clean run passed', () => {
    const verdict = judgeFault(definition, report('selection-hold', [row('a', [0, 120])]), report(null, [row('a', [0, 0])]))
    expect(verdict).toEqual({ reached: 1, missed: [], unrecorded: [], notClean: [] })
  })

  it('reports a step that already fails without the fault', () => {
    const verdict = judgeFault(definition, report('selection-hold', [row('a', [0, 7974])]), report(null, [row('a', [0, 7974])]))
    expect(verdict.notClean).toEqual(['a selection page-to-scene'])
  })

  it('reports a recording the clean report lacks', () => {
    const verdict = judgeFault(definition, report('selection-hold', [row('a', [5])]), report(null, [row('b', [0])]))
    expect(verdict.notClean).toEqual(['a selection page-to-scene'])
  })

  it('does not ask a shade fault to fail a handoff whose allowance accepts the shade', () => {
    const allowed = (name: string, pixels: number, maxDelta: number): ReportRow => ({
      ...row(name, [pixels]),
      handoffs: [{ label: 'selection page-to-scene (1 of 1)', worst: { pixels, maxDelta, interior: pixels }, maxDelta, allowance: { step: 'selection', levels: 1, decision: 107 } }],
    })
    const clean = report(null, [allowed('a', 0, 0)])
    expect(judgeFault({ ...definition, acts: 'interior', levels: 1 }, report('interior-shade', [allowed('a', 9, 1)]), clean)).toEqual({ reached: 1, missed: [], unrecorded: [], notClean: [] })
    expect(judgeFault({ ...definition, acts: 'interior', levels: 2 }, report('flight-shade', [allowed('a', 9, 2)]), clean).missed).toEqual([])
    expect(judgeFault({ ...definition, acts: 'interior', levels: 2 }, report('flight-shade', [allowed('a', 9, 1)]), clean).missed).toEqual(['a selection page-to-scene'])
  })

  it('reports a step with no failing handoff under the fault', () => {
    const verdict = judgeFault(definition, report('selection-hold', [row('a', [0, 0])]), report(null, [row('a', [0, 0])]))
    expect(verdict.missed).toEqual(['a selection page-to-scene'])
  })

  it('counts a ramp fault caught only by failing pixels on the corner ramp', () => {
    const onRamp = (name: string, pixels: number, ramp: number): ReportRow => ({
      ...row(name, [pixels]),
      handoffs: [{ label: 'selection page-to-scene (1 of 1)', worst: { pixels, byRule: { ramp }, interior: pixels - ramp } }],
    })
    const clean = report(null, [onRamp('a', 0, 0), onRamp('b', 0, 0)])
    const faulted = report('corner-shade', [onRamp('a', 3, 0), onRamp('b', 3, 2)])
    expect(judgeFault({ ...definition, acts: 'ramp' }, faulted, clean).missed).toEqual(['a selection page-to-scene'])
    expect(judgeFault({ ...definition, acts: 'interior' }, faulted, clean).missed).toEqual([])
    expect(judgeFault({ ...definition, acts: 'interior' }, report('interior-shade', [onRamp('a', 2, 2)]), report(null, [onRamp('a', 0, 0)])).missed).toEqual(['a selection page-to-scene'])
  })

  it('counts a caret fault caught only by failing pixels after the focused field', () => {
    const afterField = (name: string, pixels: number, after: number): ReportRow => ({
      ...row(name, [pixels]),
      handoffs: [{ label: 'selection page-to-scene (1 of 1)', worst: { pixels, byRule: { caret: after }, interior: pixels - after } }],
    })
    const clean = report(null, [afterField('a', 0, 0), afterField('b', 0, 0)])
    const faulted = report('caret-shade', [afterField('a', 4, 0), afterField('b', 4, 3)])
    expect(judgeFault({ ...definition, acts: 'caret' }, faulted, clean).missed).toEqual(['a selection page-to-scene'])
    expect(judgeFault({ ...definition, acts: 'interior' }, report('interior-shade', [afterField('a', 3, 3)]), report(null, [afterField('a', 0, 0)])).missed).toEqual(['a selection page-to-scene'])
  })

  it('counts an interior fault by the failing pixels on neither the ramp nor the content after a field, where the two overlap', () => {
    const overlapping = (name: string, pixels: number, interior: number): ReportRow => ({
      ...row(name, [pixels]),
      handoffs: [{ label: 'selection page-to-scene (1 of 1)', worst: { pixels, byRule: { ramp: 3, caret: 3 }, interior } }],
    })
    const clean = report(null, [overlapping('a', 0, 0), overlapping('b', 0, 0)])
    const faulted = report('interior-shade', [overlapping('a', 5, 1), overlapping('b', 4, 0)])
    expect(judgeFault({ ...definition, acts: 'interior' }, faulted, clean).missed).toEqual(['b selection page-to-scene'])
  })

  it('asks a step only of recordings whose case runs it', () => {
    const plainOnly: ReportRow = { ...row('motion', []), steps: ['plain'] }
    const verdict = judgeFault(definition, report('selection-hold', [row('a', [0, 120]), plainOnly]), report(null, [row('a', [0, 0]), plainOnly]))
    expect(verdict).toEqual({ reached: 2, missed: [], unrecorded: [], notClean: [] })
  })

  it('misses a step that no reached recording runs', () => {
    const plainOnly: ReportRow = { ...row('motion', []), steps: ['plain'] }
    const verdict = judgeFault(definition, report('selection-hold', [plainOnly]), report(null, [plainOnly]))
    expect(verdict.missed).toEqual(['selection page-to-scene: no recording runs the step'])
  })

  it('judges every step a recording runs when the fault names every step', () => {
    const seam = (name: string, pixels: number): ReportRow => ({
      ...row(name, []),
      steps: ['seam'],
      handoffs: [{ label: 'seam page-to-scene (1 of 1)', worst: { pixels, interior: pixels } }],
    })
    const every = { ...definition, steps: 'every' as const }
    const verdict = judgeFault(every, report('half-pixel', [seam('a', 40), seam('b', 0)]), report(null, [seam('a', 0), seam('b', 0)]))
    expect(verdict).toEqual({ reached: 2, missed: ['b seam page-to-scene'], unrecorded: [], notClean: [] })
  })

  it('refuses a clean report recorded under a fault', () => {
    expect(() => judgeFault(definition, report('selection-hold', [row('a', [5])]), report('half-pixel', [row('a', [0])]))).toThrow(/under fault half-pixel/)
  })
})
