import { describe, expect, it } from 'vitest'
import { IncompleteScreencastError } from '../screencastCoverage.ts'
import { recordAttempts, reportFields } from './recordAttempts.ts'

const scripted = (results: readonly (string | Error)[]) => {
  let calls = 0
  const record = async (): Promise<string> => {
    const result = results[calls++]
    if (result === undefined) throw new Error('recorded more often than scripted')
    if (result instanceof Error) throw result
    return result
  }
  return { record, calls: () => calls }
}

describe('recordAttempts', () => {
  it('keeps the first recording that is not refused, with the refusals before it', async () => {
    const run = scripted([new IncompleteScreencastError('skipped page frame 12'), 'recorded'])
    const lines: string[] = []
    expect(await recordAttempts(run.record, 3, (line) => lines.push(line))).toEqual({ value: 'recorded', refusals: ['skipped page frame 12'] })
    expect(run.calls()).toBe(2)
    expect(lines).toEqual(['attempt 1 refused as incomplete, retrying: skipped page frame 12'])
  })

  it('fails a recording refused on every attempt, naming the refusal and each reason', async () => {
    const run = scripted(['a', 'b', 'c'].map((frame) => new IncompleteScreencastError(`skipped page frame ${frame}`)))
    const outcome = await recordAttempts(run.record, 3, () => {})
    expect(outcome).toEqual({
      error: 'refused as incomplete on all 3 attempts: skipped page frame a; skipped page frame b; skipped page frame c',
      refused: true,
      refusals: ['skipped page frame a', 'skipped page frame b', 'skipped page frame c'],
    })
    expect(run.calls()).toBe(3)
  })

  it('fails at once on an error that is not a refusal', async () => {
    const run = scripted([new IncompleteScreencastError('unreadable clock strip'), new Error('No hold change settled within 60000 ms (1 so far)'), 'recorded'])
    expect(await recordAttempts(run.record, 3, () => {})).toEqual({
      error: 'No hold change settled within 60000 ms (1 so far)',
      refused: false,
      refusals: ['unreadable clock strip'],
    })
    expect(run.calls()).toBe(2)
  })

  it('records once when one attempt is allowed', async () => {
    const run = scripted([new IncompleteScreencastError('skipped page frame 3'), 'recorded'])
    expect(await recordAttempts(run.record, 1, () => {})).toMatchObject({ refused: true, refusals: ['skipped page frame 3'] })
    expect(run.calls()).toBe(1)
  })

  it('reports a recording kept after a refusal with its handoffs and the refusal', async () => {
    const run = scripted([new IncompleteScreencastError('skipped page frame 7'), 'recorded'])
    expect(reportFields(await recordAttempts(run.record, 3, () => {}))).toEqual({ handoffs: 'recorded', refusals: ['skipped page frame 7'] })
  })

  it('reports a recording refused on every attempt as a refused error with each reason', async () => {
    const run = scripted([new IncompleteScreencastError('a'), new IncompleteScreencastError('b')])
    expect(reportFields(await recordAttempts(run.record, 2, () => {}))).toEqual({
      error: 'refused as incomplete on all 2 attempts: a; b',
      refused: true,
      refusals: ['a', 'b'],
    })
  })

  it('rejects an attempt count below one', async () => {
    await expect(recordAttempts(async () => 'recorded', 0, () => {})).rejects.toThrow('at least 1')
  })
})
