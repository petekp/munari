import { describe, expect, it } from 'vitest'
import { boxCells, buildPlaneArrays, planeTicks, segmentCuts } from './surfacePlane'

describe('surface plane', () => {
  it('builds the same plane from a count and from its cuts', () => {
    const build = (columns: number | readonly number[], rows: number | readonly number[]) =>
      buildPlaneArrays(90, 50, planeTicks(segmentCuts(columns, 'columns'), 90, 0), planeTicks(segmentCuts(rows, 'rows'), 50, 0))
    expect(build([1 / 3, 2 / 3], [0.2, 0.4, 0.6, 0.8])).toEqual(build(3, 5))
  })

  it('puts a vertex on every cut, measured from the top left of the box', () => {
    const plane = buildPlaneArrays(100, 40, planeTicks([0.1, 0.25], 100, 0), planeTicks([0.75], 40, 0))
    expect(Array.from(plane.positions.filter((_, i) => i % 3 === 0).slice(0, 4))).toEqual([-50, -40, -25, 50])
    expect(Array.from(plane.positions.filter((_, i) => i % 3 === 1).filter((_, i) => i % 4 === 0))).toEqual([20, -10, -20])
    expect(plane.uvs[1]).toBe(1)
    expect(plane.indices.length).toBe(3 * 2 * 6)
  })

  it('cuts the apron into cells no wider than the box cell beside it', () => {
    const ticks = planeTicks([0.01, 0.5], 200, 7)
    expect(ticks.slice(0, 7)).toEqual([-7, -5.25, -3.5, -1.75, 0, 2, 100])
    const steps = ticks.slice(1).map((t, i) => t - (ticks[i] ?? 0))
    expect(ticks.at(-1)).toBe(207)
    expect(steps.at(-1)).toBeCloseTo(7, 9)
  })

  it('finds every cell inside the box, and none of the apron', () => {
    const xs = planeTicks([0.25, 0.5], 100, 8)
    const ys = planeTicks([0.5], 60, 8)
    const plane = buildPlaneArrays(100, 60, xs, ys)
    const box = boxCells(plane.indices, 100, 60, xs, ys)
    const area = Array.from({ length: box.length / 3 }, (_, triangle) => {
      const [a, b, c] = [0, 1, 2].map((corner) => (box[triangle * 3 + corner] ?? 0) * 3).map((at) => [plane.positions[at] ?? NaN, plane.positions[at + 1] ?? NaN] as const)
      if (!a || !b || !c) throw new Error('A triangle lacks a corner')
      for (const [x, y] of [a, b, c]) expect(Math.abs(x) <= 50 && Math.abs(y) <= 30).toBe(true)
      return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2
    })
    expect(area.reduce((sum, one) => sum + one, 0)).toBeCloseTo(100 * 60, 3)
  })

  it('refuses an axis that is not a whole count or rising cuts inside the box', () => {
    for (const axis of [0, 2.5, -1, Number.NaN, [0.5, 0.5], [0.6, 0.4], [0, 0.5], [0.5, 1], [Number.NaN]]) {
      expect(() => segmentCuts(axis, 'columns')).toThrow(/Surface segments: columns/)
    }
  })
})
