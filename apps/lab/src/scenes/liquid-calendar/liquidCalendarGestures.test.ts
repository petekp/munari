import { describe, expect, it } from 'vitest'
import type { Placed, PlanSize } from './liquidCalendarLaw'
import { cutAt, firstFree, placeAt } from './liquidCalendarPlaces'
import { Swipe } from './liquidCalendarSwipe'

const size: PlanSize = { rooms: 2, hours: 9, aspect: 1 }
const at = (id: number, room: number, top: number, bottom: number): Placed => ({ id, span: { left: room, right: room + 1, top, bottom } })

describe('a new meeting', () => {
  it('lies around the finger on quarter hours', () => {
    expect(placeAt(size, [], 1.4, 4.1)).toEqual({ left: 1, right: 2, top: 3.5, bottom: 4.5 })
  })
  it('fits into the gap it is made in', () => {
    expect(placeAt(size, [at(0, 0, 1, 3), at(1, 0, 3.75, 5)], 0.5, 3.1)).toEqual({ left: 0, right: 1, top: 3, bottom: 3.75 })
  })
  it('is the shortest there is where the gap is shorter', () => {
    const { top, bottom } = placeAt(size, [at(0, 0, 1, 3), at(1, 0, 3.25, 5)], 0.5, 3.1)
    expect(bottom - top).toBe(0.5)
  })
  it('made by key takes the first free hour, and none in a full day', () => {
    expect(firstFree(size, [at(0, 0, 0, 8.5)])).toEqual({ left: 1, right: 2, top: 0, bottom: 1 })
    expect(firstFree(size, [at(0, 0, 0, 9), at(1, 1, 0, 9)])).toBeNull()
  })
})

describe('a cut', () => {
  it('leaves two meetings no shorter than the shortest', () => {
    expect(cutAt({ left: 0, right: 1, top: 1, bottom: 3 }, 1.1)).toBe(1.5)
    expect(cutAt({ left: 0, right: 1, top: 1, bottom: 1.75 }, 1.4)).toBeNull()
  })
})

describe('a swipe', () => {
  const boxes = [{ id: 7, box: { left: 100, right: 200, top: 100, bottom: 300 } }]
  it.each([['left', 80, 220], ['right', 220, 80]])('cuts once what it crosses from the %s, also in one jump', (_, from, to) => {
    const swipe = new Swipe({ x: from, y: 180 })
    expect(swipe.move({ x: to, y: 180 }, boxes)).toEqual([{ id: 7, y: 180 }])
    expect(swipe.move({ x: from, y: 180 }, boxes)).toEqual([])
  })
  it('cuts nothing when it stops short or comes in from above', () => {
    expect(new Swipe({ x: 80, y: 180 }).move({ x: 150, y: 180 }, boxes)).toEqual([])
    expect(new Swipe({ x: 120, y: 80 }).move({ x: 190, y: 280 }, boxes)).toEqual([])
  })
})
