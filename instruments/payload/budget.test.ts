import { describe, expect, it } from 'vitest'
import { judgeEntry, recordShrinks, SHRINK_SLACK_BYTES } from './budget'

const entry = { name: 'encodedOutput', recordedBytes: 129_800, headroomBytes: 1_500 }

describe('payload budget rule', () => {
  it('passes an entry at its recorded size plus its headroom', () => {
    expect(judgeEntry({ ...entry, measuredBytes: 131_300 })).toMatchObject({ verdict: 'ok', limitBytes: 131_300, leftBytes: 0 })
  })

  it('fails an entry one byte past its recorded size plus its headroom', () => {
    expect(judgeEntry({ ...entry, measuredBytes: 131_301 }).verdict).toBe('over')
  })

  it('passes a shrink within the slack and fails one past it until it is recorded', () => {
    expect(judgeEntry({ ...entry, measuredBytes: 129_800 - SHRINK_SLACK_BYTES }).verdict).toBe('ok')
    expect(judgeEntry({ ...entry, measuredBytes: 129_799 - SHRINK_SLACK_BYTES }).verdict).toBe('shrunk')
  })

  it('fails the entry that regressed and names it', () => {
    const results = [
      judgeEntry({ ...entry, measuredBytes: 129_800 }),
      judgeEntry({ name: 'surface', recordedBytes: 531_600, headroomBytes: 2_000, measuredBytes: 700_000 }),
    ]
    expect(results.filter((result) => result.verdict !== 'ok').map((result) => result.name)).toEqual(['surface'])
  })

  it('records a shrink past the slack at its measured size and keeps the headroom, and leaves a smaller shrink and growth alone', () => {
    const budget = { recordedBytes: 1_000, headroomBytes: 50 }
    expect(recordShrinks({ shrank: budget, noise: budget, grew: budget }, { shrank: 999 - SHRINK_SLACK_BYTES, noise: 1_000 - SHRINK_SLACK_BYTES, grew: 1_040 })).toEqual({
      shrank: { recordedBytes: 999 - SHRINK_SLACK_BYTES, headroomBytes: 50 },
      noise: budget,
      grew: budget,
    })
  })

  it('refuses a budget that does not hold whole byte counts', () => {
    expect(() => judgeEntry({ name: 'stale', measuredBytes: 1_000, recordedBytes: Number.NaN, headroomBytes: 50 })).toThrow(/stale's recordedBytes/)
  })
})
