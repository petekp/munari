import { describe, expect, it } from 'vitest'
import { judgeFault } from './faultVerdict.ts'
import type { Report, ReportRow } from './report.ts'

const definition = { entries: ['root'], engines: ['native'], trips: [['selection', 'page-to-scene']] as const }
const row = (name: string, pixels: readonly number[]): ReportRow => ({
  name,
  entry: 'root',
  engine: 'native',
  handoffs: pixels.map((value, index) => ({ label: `selection page-to-scene (${index + 1} of ${pixels.length})`, worst: { pixels: value } })),
})
const report = (fault: string | null, rows: readonly ReportRow[]): Report => ({ fault, window: 6, rows })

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

  it('reports a step with no failing handoff under the fault', () => {
    const verdict = judgeFault(definition, report('selection-hold', [row('a', [0, 0])]), report(null, [row('a', [0, 0])]))
    expect(verdict.missed).toEqual(['a selection page-to-scene'])
  })

  it('refuses a clean report recorded under a fault', () => {
    expect(() => judgeFault(definition, report('selection-hold', [row('a', [5])]), report('half-pixel', [row('a', [0])]))).toThrow(/under fault half-pixel/)
  })
})
