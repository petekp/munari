import { describe, expect, it } from 'vitest'
import { tallyReport, type ReportHandoff, type ReportRow } from './report.ts'

const handoff = (pixels: number): ReportHandoff => ({ label: 'plain page-to-scene', worst: { pixels, interior: pixels } })
const row = (extra: Partial<ReportRow>): ReportRow => ({ name: 'fixture/gpu', entry: 'fixture', engine: 'native', steps: ['plain'], captureStorage: 'gpu', refusals: [], ...extra })

describe('tallyReport', () => {
  it('counts a recording that failed to record once, as unrecorded, and never as a failing handoff', () => {
    const rows = [
      row({ handoffs: [handoff(0), handoff(12)] }),
      row({ error: 'Target closed', handoffs: [handoff(40)] }),
      row({ error: 'refused', refused: true, refusals: ['missed frame 3', 'missed frame 4'] }),
    ]
    expect(tallyReport(rows)).toEqual({ recordings: 3, unrecorded: 2, refused: 1, refusedAttempts: 2, handoffs: 2, failing: 1 })
  })

  it('never reports more failing handoffs than handoffs', () => {
    const rows = [row({ handoffs: [handoff(5)] }), row({ error: 'Target closed' }), row({ error: 'Target closed' })]
    const tally = tallyReport(rows)
    expect(tally.failing).toBeLessThanOrEqual(tally.handoffs)
    expect(tally).toMatchObject({ handoffs: 1, failing: 1, unrecorded: 2 })
  })
})
