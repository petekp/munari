import { describe, expect, it } from 'vitest'
import { arrange, fits, overlaps, snap, type Placed, type PlanSize, type Pushes, type Span } from './liquidCalendarLaw'

const size: PlanSize = { rooms: 4, hours: 9, aspect: 1.3 }
const at = (id: number, room: number, top: number, bottom: number): Placed => ({ id, span: { left: room, right: room + 1, top, bottom } })
const plan = [at(0, 0, 1, 2), at(1, 0, 3, 5), at(2, 0, 5, 6), at(3, 1, 3, 4), at(4, 1, 8, 9)]
const holding = (id: number, passes: boolean) => new Map<number, Pushes>([[id, { sides: new Map(), passes, isHeld: true }]])
const withSpan = (id: number, span: Span) => plan.map((item) => (item.id === id ? { id, span } : item))
const spanOf = (placed: readonly Placed[], id: number) => placed.find((item) => item.id === id)?.span

describe('making way', () => {
  it('squeezes and slides what a stretched meeting reaches, and passes the rest on', () => {
    const placed = arrange(size, withSpan(0, { left: 0, right: 1, top: 1, bottom: 4 }), [0], holding(0, false))
    expect(overlaps(placed)).toBe(false)
    expect(spanOf(placed, 1)).toMatchObject({ top: 4, bottom: 5.4 })
    expect(spanOf(placed, 2)?.top).toBeCloseTo(5.4)
  })

  it('brings a pushed meeting back when nothing needs its place', () => {
    const holds = holding(0, false)
    arrange(size, withSpan(0, { left: 0, right: 1, top: 1, bottom: 4 }), [0], holds)
    expect(arrange(size, plan, [0], holds)).toEqual(plan)
  })

  it('keeps every meeting inside the day and apart, wherever one is carried', () => {
    const holds = holding(1, true)
    for (let step = 0; step <= 28; step++) {
      for (const room of [0, 1, 2]) {
        const top = step / 4
        const placed = arrange(size, withSpan(1, { left: room, right: room + 1, top, bottom: top + 2 }), [1], holds)
        expect(overlaps(placed)).toBe(false)
        for (const { span } of placed) {
          expect(span.top).toBeGreaterThanOrEqual(0)
          expect(span.bottom).toBeLessThanOrEqual(9)
          expect(span.bottom - span.top).toBeGreaterThanOrEqual(0.5 - 1e-9)
        }
      }
    }
  })

  it('narrows a meeting reached from the side before it has to share its room', () => {
    const placed = arrange(size, withSpan(1, { left: 0.3, right: 1.3, top: 3, bottom: 5 }), [1], holding(1, true))
    expect(spanOf(placed, 3)).toMatchObject({ left: 1.3, right: 2, top: 3, bottom: 4 })
  })

  it('refuses a day that leaves a pushed meeting no time', () => {
    const all = { left: 0, right: 1, top: 0, bottom: 9 }
    const day = [at(0, 0, 2, 4), at(1, 0, 7, 8.5)]
    const stretched = (bottom: number) => arrange(size, [{ id: 0, span: { ...all, bottom } }, at(1, 0, 7, 8.5)], [0], new Map())
    expect(fits(size, day)).toBe(true)
    expect(fits(size, stretched(8.5))).toBe(true)
    expect(fits(size, stretched(9))).toBe(false)
  })

  it('refuses a long meeting in a room where two others keep less than their shortest', () => {
    const dropped = (bottom: number) => arrange(size, [{ id: 9, span: { left: 0, right: 1, top: 0, bottom } }, at(0, 0, 1, 2), at(1, 0, 4, 5)], [9], new Map())
    expect(fits(size, dropped(8))).toBe(true)
    expect(fits(size, dropped(8.5))).toBe(false)
  })

  it('puts meetings down on whole rooms and quarter hours', () => {
    expect(snap(size, { left: 2.7, right: 3.7, top: 7.9, bottom: 9.9 }, true)).toEqual({ left: 3, right: 4, top: 7, bottom: 9 })
    expect(snap(size, { left: 0.2, right: 2.6, top: 1.1, bottom: 1.3 }, false)).toEqual({ left: 0, right: 3, top: 1, bottom: 1.5 })
  })
})
