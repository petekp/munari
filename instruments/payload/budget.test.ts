import { describe, expect, it } from 'vitest'
import { judgeEntry, parseBudgets, recordShrinks, SHRINK_SLACK_BYTES } from './budget'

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
    const loaded = { recordedBytes: 1_000, headroomBytes: 50 }
    const deferred = { recordedBytes: 5_000, headroomBytes: 0 }
    const sizes = { loaded, deferred }
    expect(recordShrinks({ loadedShrank: sizes, deferredShrank: sizes, noise: sizes }, {
      loadedShrank: { loaded: 999 - SHRINK_SLACK_BYTES, deferred: 5_040 },
      deferredShrank: { loaded: 1_040, deferred: 4_999 - SHRINK_SLACK_BYTES },
      noise: { loaded: 1_000 - SHRINK_SLACK_BYTES, deferred: 5_000 - SHRINK_SLACK_BYTES },
    })).toEqual({
      loadedShrank: { loaded: { recordedBytes: 999 - SHRINK_SLACK_BYTES, headroomBytes: 50 }, deferred },
      deferredShrank: { loaded, deferred: { recordedBytes: 4_999 - SHRINK_SLACK_BYTES, headroomBytes: 0 } },
      noise: sizes,
    })
  })

  it('refuses a budgets file whose entry lacks a deferred budget', () => {
    expect(() => parseBudgets(JSON.stringify({ surface: { recordedBytes: 549_120, headroomBytes: 85 } }))).toThrow(/loaded budget of whole bytes for surface/)
    expect(() => parseBudgets(JSON.stringify({ surface: { loaded: { recordedBytes: 549_120, headroomBytes: 85 } } }))).toThrow(/deferred budget of whole bytes for surface/)
  })

  it('refuses a budget that does not hold whole byte counts', () => {
    expect(() => judgeEntry({ name: 'stale', measuredBytes: 1_000, recordedBytes: Number.NaN, headroomBytes: 50 })).toThrow(/stale's recordedBytes/)
  })
})
