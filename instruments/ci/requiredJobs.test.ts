import { describe, expect, it } from 'vitest'
import { jobsNotPassed, summaryMarkdown } from './requiredJobs.mjs'

describe('the required job verdict', () => {
  it('fails on a job that failed, was cancelled or was skipped', () => {
    expect(jobsNotPassed({ a: { result: 'success' }, b: { result: 'failure' }, c: { result: 'cancelled' }, d: { result: 'skipped' } })).toEqual([
      { job: 'b', result: 'failure' },
      { job: 'c', result: 'cancelled' },
      { job: 'd', result: 'skipped' },
    ])
  })

  it('passes when every job succeeded', () => {
    expect(jobsNotPassed({ a: { result: 'success' }, b: { result: 'success' } })).toEqual([])
  })
})

describe('the run summary', () => {
  it('lists each step whose first attempt failed with both attempts', () => {
    const summary = summaryMarkdown([], [
      { artifact: 'gate-results-plume-0-attempt-1', step: 'gate:plume-flow', outcome: 'passed on retry', attempts: [{ attempt: 1, passed: false, exit: 1, signal: null, timedOut: false, seconds: 40 }, { attempt: 2, passed: true, exit: 0, signal: null, timedOut: false, seconds: 38 }] },
      { artifact: 'gate-results-plume-0-attempt-1', step: 'gate:other', outcome: 'passed', attempts: [{ attempt: 1, passed: true, exit: 0, signal: null, timedOut: false, seconds: 5 }] },
    ])
    expect(summary).toContain('2 recorded, 1 with a failed first attempt')
    expect(summary).toContain('| gate-results-plume-0-attempt-1 | gate:plume-flow | passed on retry | 1: exit 1 in 40 s; 2: passed in 38 s |')
  })
})
