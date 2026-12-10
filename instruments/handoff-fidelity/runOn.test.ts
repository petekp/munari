import { describe, expect, it } from 'vitest'
import { measureTravel, runOnHolds, stopOf } from './runOn.ts'

const TRACK = 238
const BAR = 17

function trackWithBar(width: number, height: number, barLeft: number, barWidth: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let x = 0; x < width; x++) {
    const covered = Math.max(0, Math.min(x + 1, barLeft + barWidth) - Math.max(x, barLeft))
    const value = Math.round(TRACK + (BAR - TRACK) * covered)
    for (let y = 0; y < height; y++) data.set([value, value, value, 255], (y * width + x) * 4)
  }
  return data
}

const FRAME_TRAVEL = 3.42
const travelOf = (shift: number) => measureTravel(trackWithBar(120, 24, 30, 60), trackWithBar(120, 24, 30 + shift, 60), 120, 24, 'x', FRAME_TRAVEL * 4)

describe('the travel between two frames', () => {
  it('reads a bar one frame of travel on to within a quarter of a pixel', () => {
    expect(Math.abs(travelOf(FRAME_TRAVEL) - FRAME_TRAVEL)).toBeLessThan(0.25)
  })

  it('reads a bar that held still as no travel', () => {
    expect(Math.abs(travelOf(0))).toBeLessThan(0.25)
  })

  it('reads backward travel with its sign', () => {
    expect(Math.abs(travelOf(-FRAME_TRAVEL) + FRAME_TRAVEL)).toBeLessThan(0.25)
  })

  it('reads travel along y from rows', () => {
    const column = (top: number) => {
      const data = new Uint8ClampedArray(24 * 120 * 4)
      const row = trackWithBar(120, 1, top, 60)
      for (let y = 0; y < 120; y++) for (let x = 0; x < 24; x++) data.set(row.subarray(y * 4, y * 4 + 4), (y * 24 + x) * 4)
      return data
    }
    expect(Math.abs(measureTravel(column(30), column(36.84), 24, 120, 'y', 16) - 6.84)).toBeLessThan(0.25)
  })
})

describe('the run-on verdict', () => {
  const judged = (shift: number) => runOnHolds({ expected: FRAME_TRAVEL, measured: travelOf(shift), tolerance: FRAME_TRAVEL / 2 })

  it('passes content that runs on one frame of travel', () => {
    expect(judged(FRAME_TRAVEL)).toBe(true)
  })

  it('fails content that holds the landing pose a frame longer', () => {
    expect(judged(0)).toBe(false)
  })

  it('fails content that runs on two frames of travel', () => {
    expect(judged(2 * FRAME_TRAVEL)).toBe(false)
  })
})

describe('the stop at a lift', () => {
  const pair = (shift: number) => ({ expected: FRAME_TRAVEL, measured: travelOf(shift), tolerance: FRAME_TRAVEL / 2 })
  const stopped = (...shifts: number[]) => {
    const stop = stopOf(shifts.map(pair))
    return stop !== null && runOnHolds(stop)
  }

  it('passes content whose last move is one frame of travel forward', () => {
    expect(stopped(FRAME_TRAVEL, FRAME_TRAVEL, 0, 0, 0)).toBe(true)
  })

  it('fails content that steps back one frame of travel as it stops', () => {
    expect(stopped(FRAME_TRAVEL, FRAME_TRAVEL, -FRAME_TRAVEL, 0, 0)).toBe(false)
  })

  it('fails content that skips a frame of travel as it stops', () => {
    expect(stopped(FRAME_TRAVEL, 2 * FRAME_TRAVEL, 0, 0)).toBe(false)
  })

  it('finds no stop in content that stood still throughout', () => {
    expect(stopOf([0, 0, 0].map(pair))).toBeNull()
  })
})
