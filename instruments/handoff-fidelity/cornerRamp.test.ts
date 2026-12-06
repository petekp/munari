import { describe, expect, it } from 'vitest'
import { cornerRampMask, type RoundedBox } from './cornerRamp.ts'

const card = (radius: number, left = 10, top = 10): RoundedBox => ({
  left,
  top,
  right: left + 100,
  bottom: top + 60,
  radii: [[radius, radius], [radius, radius], [radius, radius], [radius, radius]],
})
const area = { left: 0, top: 0, width: 130, height: 90 }
const onRamp = (mask: Uint8Array, x: number, y: number, width = area.width) => mask[y * width + x] === 1

describe('cornerRampMask', () => {
  it('marks the pixels the arc crosses and nothing inside, outside or on a straight edge', () => {
    const mask = cornerRampMask([card(12)], area, 1, 1)
    expect(onRamp(mask, 13, 13)).toBe(true)
    expect(onRamp(mask, 106, 66)).toBe(true)
    expect(onRamp(mask, 10, 10)).toBe(false)
    expect(onRamp(mask, 16, 16)).toBe(false)
    expect(onRamp(mask, 60, 10)).toBe(false)
    expect(onRamp(mask, 10, 40)).toBe(false)
    expect(onRamp(mask, 60, 40)).toBe(false)
  })

  it('marks no pixel of a square box, even off the pixel grid', () => {
    const mask = cornerRampMask([card(0, 10.5, 10.5)], area, 2, 2)
    expect(mask.some((value) => value === 1)).toBe(false)
  })

  it('leaves a straight edge at half a pixel off the ramp beside a rounded corner', () => {
    const mask = cornerRampMask([card(12, 10.5, 10)], area, 1, 1)
    expect(onRamp(mask, 10, 40)).toBe(false)
    expect(onRamp(mask, 13, 14)).toBe(true)
  })

  it('maps the same arc to device pixels at device scale 2', () => {
    const doubled = { left: 0, top: 0, width: 260, height: 180 }
    const mask = cornerRampMask([card(12)], doubled, 2, 2)
    expect(onRamp(mask, 27, 27, doubled.width)).toBe(true)
    expect(onRamp(mask, 21, 21, doubled.width)).toBe(false)
    expect(onRamp(mask, 34, 34, doubled.width)).toBe(false)
  })

  it('places the mask relative to the compared area', () => {
    const offset = { left: 5, top: 5, width: 20, height: 20 }
    const mask = cornerRampMask([card(12)], offset, 1, 1)
    expect(onRamp(mask, 13 - offset.left, 13 - offset.top, offset.width)).toBe(true)
  })

  it('follows each axis of an elliptical corner', () => {
    const box: RoundedBox = { left: 0, top: 0, right: 100, bottom: 60, radii: [[40, 10], [0, 0], [0, 0], [0, 0]] }
    const mask = cornerRampMask([box], { left: 0, top: 0, width: 100, height: 60 }, 1, 1)
    expect(onRamp(mask, 40, 0, 100)).toBe(false)
    expect(onRamp(mask, 20, 1, 100)).toBe(true)
    expect(onRamp(mask, 1, 10, 100)).toBe(false)
    expect(onRamp(mask, 98, 0, 100)).toBe(false)
  })
})
