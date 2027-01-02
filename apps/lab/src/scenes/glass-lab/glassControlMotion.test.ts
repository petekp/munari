import { describe, expect, it } from 'vitest'
import { Response } from './glassControlMotion'

describe('grabbing moving glass', () => {
  it.each([
    ['switch', -11],
    ['slider', -72.52],
    ['segments', -100],
  ] as const)('preserves the %s lens when a new press interrupts a canceled drag', (kind, x) => {
    const model = new Response(kind)
    model.input([0, x, 0, 0])
    model.sample(14)
    model.input([32, x + 21, 0, 1])
    model.input([50, x, 0, 1])
    model.input([66, x + 15, 0, 1])
    model.input([100, x, 0, 4])
    const before = model.sample(185)
    expect(before.alpha).toBeGreaterThan(0)
    model.input([185, before.x, 0, 0])
    const grabbed = model.sample(185)
    expect(grabbed.x).toBeCloseTo(before.x, 8)
    expect(grabbed.width).toBeCloseTo(before.width, 8)
    expect(grabbed.height).toBeCloseTo(before.height, 8)
    expect(grabbed.alpha).toBeCloseTo(before.alpha, 8)
    model.input([230, before.x, 0, 4])
    expect(model.sample(2500).active).toBe(false)
  })

  it('finishes the selected trip when the user cancels a tap elsewhere', () => {
    const model = new Response('segments')
    model.input([0, 100, 0, 0])
    model.input([50, 100, 0, 3])
    const moving = model.sample(150)
    expect(moving.x).toBeGreaterThan(-50)
    expect(moving.x).toBeLessThan(100)
    model.input([150, -100, 0, 0])
    model.input([310, -100, 0, 4])
    const settled = model.sample(2200)
    expect(settled.value).toBe(1)
    expect(settled.x).toBeCloseTo(100)
    expect(settled.active).toBe(false)
  })
})
