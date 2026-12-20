import { describe, expect, it } from 'vitest'
import { SHARE, SHARE_WINDOW_MS, shareOverruns, shareSpentFraction } from './gpuShare.mjs'

const BURST_MS = SHARE * SHARE_WINDOW_MS

function evenly(count: number, apartMs: number): number[] {
  return Array.from({ length: count }, (_, index) => index * apartMs)
}

describe('GPU share of live bakes', () => {
  it('passes bakes spaced exactly at their share, however long the run', () => {
    expect(shareOverruns(evenly(200, 18 / SHARE), 18)).toEqual([])
  })

  it('passes one burst on top of the share, and fails a burst of one bake more', () => {
    const burstBakes = Math.floor(BURST_MS / 6) + 1
    const repaid = (6 * burstBakes - BURST_MS) / SHARE + 0.01
    const burst = (extra: number) => [...evenly(burstBakes + extra, 0), ...evenly(50, 6 / SHARE).map((start) => start + repaid)]
    expect(shareOverruns(burst(0), 6)).toEqual([])
    expect(shareOverruns(burst(1), 6)).not.toEqual([])
  })

  it('fails bakes that hold the whole GPU, back to back', () => {
    const overruns = shareOverruns(evenly(20, 18), 18)
    expect(overruns.length).toBeGreaterThan(0)
    expect(overruns[0]).toMatchObject({ first: 0, last: 19 })
  })

  it('fails a share a little over the contract once the run outlasts the burst', () => {
    expect(shareOverruns(evenly(10, 18 / (SHARE * 1.1)), 18)).toEqual([])
    expect(shareOverruns(evenly(400, 18 / (SHARE * 1.1)), 18)).not.toEqual([])
  })

  it('reads the worst stretch over its allowance exactly when the run overruns', () => {
    expect(shareSpentFraction(evenly(200, 18 / SHARE), 18)).toBeLessThan(1)
    expect(shareSpentFraction(evenly(10, 18 / (SHARE * 1.1)), 18)).toBeLessThan(1)
    expect(shareSpentFraction(evenly(400, 18 / (SHARE * 1.1)), 18)).toBeGreaterThan(1)
    expect(shareSpentFraction([0, 4 * 54, 7 * 54], 54)).toBeCloseTo(54 / (SHARE * 3 * 54 + SHARE * SHARE_WINDOW_MS))
  })
})
