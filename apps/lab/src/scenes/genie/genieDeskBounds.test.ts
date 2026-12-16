import { describe, expect, it } from 'vitest'

import { dragBounds, fitToDesk } from './genieDeskBounds'
import { KEEP } from './genieTuning'

const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height })
const desk = box(0, 0, 390, 442)

describe('dragBounds', () => {
  it('lets a window travel to each edge of the desk and no further', () => {
    expect(dragBounds(box(20, 50, 300, 200), desk)).toEqual({
      minX: KEEP - 320,
      maxX: 390 - KEEP - 20,
      minY: -50,
      maxY: 442 - 250,
    })
  })

  it('never moves a window that already sits past a bound when the drag starts', () => {
    const above = dragBounds(box(20, -41, 300, 200), desk)
    expect(above.minY).toBe(0)
    expect(above.maxY).toBeGreaterThan(0)
    const below = dragBounds(box(20, 300, 300, 200), desk)
    expect(below.maxY).toBe(0)
    expect(below.minY).toBe(-300)
  })
})

describe('fitToDesk', () => {
  it('leaves a window inside the desk where it is', () => {
    expect(fitToDesk(box(20, 50, 300, 200), desk, { x: 15, y: -30 })).toEqual({ x: 0, y: 0 })
  })

  it('lifts a window whose bottom is below the desk, offset or not', () => {
    expect(fitToDesk(box(20, 300, 300, 200), desk, { x: 0, y: 0 }).y).toBe(-58)
    expect(fitToDesk(box(20, 300, 300, 200), desk, { x: 0, y: 120 }).y).toBe(-58)
  })

  it('lifts no further than the desk top', () => {
    expect(fitToDesk(box(20, 10, 300, 480), desk, { x: 0, y: 0 }).y).toBe(-10)
    expect(fitToDesk(box(20, -5, 300, 480), desk, { x: 0, y: 0 }).y).toBe(0)
  })

  it('leaves a window the layout placed above the desk where the layout put it', () => {
    expect(fitToDesk(box(20, -41, 300, 200), desk, { x: 0, y: 0 })).toEqual({ x: 0, y: 0 })
  })

  it('walks a window the visitor moved past the top back by no more than the move', () => {
    expect(fitToDesk(box(20, -40, 300, 200), desk, { x: 0, y: -100 }).y).toBe(40)
    expect(fitToDesk(box(20, -40, 300, 200), desk, { x: 0, y: -15 }).y).toBe(15)
  })

  it('walks a window the visitor moved off a side back until a titlebar of it is on the desk', () => {
    expect(fitToDesk(box(500, 50, 300, 200), desk, { x: 300, y: 0 }).x).toBe(390 - KEEP - 500)
    expect(fitToDesk(box(-300, 50, 280, 200), desk, { x: -200, y: 0 }).x).toBe(KEEP + 20)
  })
})
