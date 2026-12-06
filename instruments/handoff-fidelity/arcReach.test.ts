import { describe, expect, it } from 'vitest'
import { arcReach, type ArcShape } from './arcReach.ts'

const samples = 16
const coverage = (shape: ArcShape, scale: number, x: number, y: number) => {
  let inside = 0
  for (let sy = 0; sy < samples; sy++) {
    for (let sx = 0; sx < samples; sx++) {
      const px = (x + (sx + 0.5) / samples) / scale
      const py = (y + (sy + 0.5) / samples) / scale
      const cx = Math.min(Math.max(px, shape.left + shape.radius), shape.right - shape.radius)
      const cy = Math.min(Math.max(py, shape.top + shape.radius), shape.bottom - shape.radius)
      const d = Math.hypot(px - cx, py - cy)
      const inBox = px >= shape.left && px <= shape.right && py >= shape.top && py <= shape.bottom
      if (inBox && d <= shape.radius) inside++
    }
  }
  return inside / (samples * samples)
}
const render = (shapes: readonly ArcShape[], scale: number, spread: number) => (x: number, y: number) => {
  let ink = 0
  for (const shape of shapes) {
    let sum = 0
    for (let dy = -spread; dy <= spread; dy++) for (let dx = -spread; dx <= spread; dx++) sum += coverage(shape, scale, x + dx, y + dy)
    ink = Math.max(ink, sum / (2 * spread + 1) ** 2)
  }
  return Math.round(255 * (1 - ink))
}
const filled: ArcShape = { left: 4.25, top: 4.5, right: 40.25, bottom: 40.5, radius: 12, ring: 0 }

describe('arcReach', () => {
  it('finds no reach on pixels painted at their exact coverage', () => {
    for (const scale of [1, 2]) {
      const result = arcReach(render([filled], scale, 0), [filled], scale)
      expect(result.pixels).toBeGreaterThan(0)
      expect(result.outward).toBe(0)
      expect(result.inward).toBe(0)
    }
  })

  it('finds the reach of a filter that spreads ink by a pixel', () => {
    const result = arcReach(render([filled], 1, 1), [filled], 1)
    expect(result.outward).toBeGreaterThan(0.3)
    expect(result.outward).toBeLessThan(1.5)
    expect(result.inward).toBeGreaterThan(0.3)
  })
})
