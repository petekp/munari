import { describe, expect, it } from 'vitest'
import { type FaultReport, faultRunProblems } from './faultReport.mjs'

const fault = { about: 'fixture', cases: ['drop native', 'drop snapdom'], fails: /^no frame shows the drop$/ }
const caught: FaultReport = {
  fault: 'drop-frame',
  cases: [
    { label: 'control', failure: null },
    { label: 'drop native', failure: 'no frame shows the drop' },
    { label: 'drop snapdom', failure: 'no frame shows the drop' },
  ],
}
const judge = (report: FaultReport | null, exit: { status: number | null; signal?: string | null } = { status: 1 }) =>
  faultRunProblems({ faultName: 'drop-frame', fault, exit: { signal: null, ...exit }, report })

describe('fault run judgment', () => {
  it('passes a run that failed every named case with the declared failure and nothing else', () => {
    expect(judge(caught)).toEqual([])
  })

  it('fails a named case that passed, as a removed check leaves it', () => {
    const report = { ...caught, cases: caught.cases.map((entry) => (entry.label === 'drop snapdom' ? { ...entry, failure: null } : entry)) }
    expect(judge(report)).toEqual(['drop snapdom passed, so the gate did not catch the fault there'])
  })

  it('fails a named case that failed for another reason', () => {
    const report = { ...caught, cases: [...caught.cases.slice(0, 2), { label: 'drop snapdom', failure: 'the page threw' }] }
    expect(judge(report)).toEqual(['drop snapdom: the page threw, not the declared failure /^no frame shows the drop$/'])
  })

  it('fails a case the fault does not name that failed', () => {
    const report = { ...caught, cases: [{ label: 'control', failure: 'the page threw' }, ...caught.cases.slice(1)] }
    expect(judge(report)).toEqual(['control: the page threw, a case the fault does not name'])
  })

  it('fails a named case that did not run, even when another named case caught the fault', () => {
    expect(judge({ ...caught, cases: caught.cases.slice(0, 2) })).toEqual(['drop snapdom ran 0 times, not once'])
  })

  it('fails a run that dropped a control the fault lists as passing', () => {
    const withControl = { ...fault, passes: ['control'] }
    const report = { ...caught, cases: caught.cases.slice(1) }
    expect(faultRunProblems({ faultName: 'drop-frame', fault: withControl, exit: { status: 1, signal: null }, report })).toEqual(['control, a case that must pass, ran 0 times, not once'])
    expect(faultRunProblems({ faultName: 'drop-frame', fault: withControl, exit: { status: 1, signal: null }, report: caught })).toEqual([])
  })

  it('fails a fault that names no case', () => {
    expect(faultRunProblems({ faultName: 'drop-frame', fault: { ...fault, cases: [] }, exit: { status: 1, signal: null }, report: { fault: 'drop-frame', cases: [] } })).toEqual(['drop-frame names no case or declares no failure, so a run proves nothing'])
  })

  it('fails a named case reported twice', () => {
    expect(judge({ ...caught, cases: [...caught.cases, ...caught.cases.slice(2)] })).toEqual(['drop snapdom ran 2 times, not once'])
  })

  it('fails a run that served another fault or none', () => {
    expect(judge({ ...caught, fault: null })).toEqual(['the gate served the fault null, not drop-frame'])
  })

  it('fails a run that passed, crashed, was ended or left no report', () => {
    expect(judge(caught, { status: 0 })).toEqual(['the gate exited 0; a gate that caught its fault exits 1'])
    expect(judge(caught, { status: 2 })).toEqual(['the gate exited 2; a gate that caught its fault exits 1'])
    expect(judge(caught, { status: null, signal: 'SIGTERM' })).toEqual(['the gate was ended by SIGTERM; a gate that caught its fault exits 1'])
    expect(judge(null)).toEqual(['the gate exited 1 without a fault report, so nothing says which case failed or why'])
  })
})
