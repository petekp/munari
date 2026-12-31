// Device-grid check — proves identical buffers pass at 1.0 gradient energy,
// a 0.5px bilinear shift drops energy with no zero-diff integer offset, and a
// 1px integer shift keeps energy at 1.0 while reporting the exact offset.
import { describe, expect, it } from 'vitest'
import { measureTranslatedGridShift } from './deviceGridCheck'

const WIDTH = 8
const HEIGHT = 4

function solidEdgeBuffer(edgeX: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4)
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const value = x >= edgeX ? 255 : 0
      const i = (y * WIDTH + x) * 4
      data[i] = value
      data[i + 1] = value
      data[i + 2] = value
      data[i + 3] = 255
    }
  }
  return data
}

function halfPixelShiftedEdge(edgeX: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4)
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const value = x < edgeX ? 0 : x === edgeX ? 128 : 255
      const i = (y * WIDTH + x) * 4
      data[i] = value
      data[i + 1] = value
      data[i + 2] = value
      data[i + 3] = 255
    }
  }
  return data
}

describe('measureTranslatedGridShift', () => {
  it('reports zero diffs and unit gradient energy for identical buffers', () => {
    const ref = solidEdgeBuffer(4)
    const report = measureTranslatedGridShift(ref, ref, WIDTH, HEIGHT)
    expect(report.diffPixels).toBe(0)
    expect(report.maxDelta).toBe(0)
    expect(report.energyRatio).toBeCloseTo(1, 9)
    expect(report.bestIntegerShift).toEqual({ dx: 0, dy: 0, diffPixels: 0 })
  })

  it('flags a 0.5px bilinear shift via energy drop and unresolved integer search', () => {
    const ref = solidEdgeBuffer(4)
    const blurred = halfPixelShiftedEdge(4)
    const report = measureTranslatedGridShift(ref, blurred, WIDTH, HEIGHT)
    expect(report.diffPixels).toBe(HEIGHT)
    expect(report.maxDelta).toBe(127)
    expect(report.energyRatio).toBeLessThan(0.85)
    expect(report.bestIntegerShift.diffPixels).toBeGreaterThan(0)
  })

  it('distinguishes a 1px integer shift by preserving energy and pinpointing dx = 1', () => {
    const ref = solidEdgeBuffer(4)
    const shifted = solidEdgeBuffer(5)
    const report = measureTranslatedGridShift(ref, shifted, WIDTH, HEIGHT)
    expect(report.diffPixels).toBe(HEIGHT)
    expect(report.energyRatio).toBeCloseTo(1, 9)
    expect(report.bestIntegerShift).toEqual({ dx: 1, dy: 0, diffPixels: 0 })
  })

  it('never rewards shrunk overlap on tiny 1x1 non-matching buffers', () => {
    const black = new Uint8ClampedArray([0, 0, 0, 255])
    const white = new Uint8ClampedArray([255, 255, 255, 255])
    const report = measureTranslatedGridShift(black, white, 1, 1)
    expect(report.diffPixels).toBe(1)
    expect(report.bestIntegerShift).toEqual({ dx: 0, dy: 0, diffPixels: 1 })
  })
})
