// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { columnAt, findAimTarget, slotIndex } from './flightCarry'

describe('a drop that waits for the scene', () => {
  it('lands above the same card after a card ahead of it leaves', () => {
    expect(slotIndex(['c3', 'c6', 'c7'], { col: 'today', index: 2, before: 'c6' }, 'c1')).toBe(1)
  })

  it('stays at the end of its column when the column changes', () => {
    expect(slotIndex(['c6', 'c7'], { col: 'today', index: 3, before: null }, 'c1')).toBe(2)
  })

  it('takes its slot number when the card it named has left too', () => {
    expect(slotIndex(['c3', 'c7'], { col: 'today', index: 1, before: 'c6' }, 'c1')).toBe(1)
  })

  it('counts the column without the dropped card itself', () => {
    expect(slotIndex(['c1', 'c3', 'c6'], { col: 'today', index: 1, before: 'c6' }, 'c1')).toBe(1)
  })
})

describe('the column a point drops into', () => {
  const sideBySide = [
    { col: 'queue' as const, box: { left: 60, right: 489, top: 30, bottom: 900 } },
    { col: 'today' as const, box: { left: 511, right: 940, top: 30, bottom: 900 } },
  ]
  const stacked = [
    { col: 'queue' as const, box: { left: 16, right: 374, top: 20, bottom: 1700 } },
    { col: 'today' as const, box: { left: 16, right: 374, top: 1728, bottom: 3400 } },
  ]

  it('is the column across from the point when they sit side by side, at any height', () => {
    expect(columnAt(sideBySide, 700, 2000)).toBe('today')
    expect(columnAt(sideBySide, 40, -50)).toBe('queue')
  })

  it('is none past the reach of either side', () => {
    expect(columnAt(sideBySide, 990, 400)).toBeNull()
  })

  it('is the column at the point\'s height when they are stacked', () => {
    expect(columnAt(stacked, 200, 2400)).toBe('today')
    expect(columnAt(stacked, 200, 600)).toBe('queue')
  })

  it('is the nearer column from the gap between stacked columns', () => {
    expect(columnAt(stacked, 200, 1720)).toBe('today')
    expect(columnAt(stacked, 200, 1705)).toBe('queue')
  })
})

describe('a flick between stacked columns', () => {
  const rect = (left: number, top: number, width: number, height: number) => new DOMRect(left, top, width, height)
  function phoneBoard() {
    const board = document.createElement('div')
    for (const [col, box] of [['queue', rect(16, 20, 358, 700)], ['today', rect(16, 748, 358, 700)]] as const) {
      const section = document.createElement('section')
      section.dataset.col = col
      section.getBoundingClientRect = () => box
      board.append(section)
    }
    return board
  }
  const slots = new Map([
    ['c1', rect(16, 60, 358, 150)], ['c2', rect(16, 222, 358, 150)], ['c3', rect(16, 384, 358, 150)], ['c4', rect(16, 546, 358, 150)],
    ['c5', rect(16, 788, 358, 150)], ['c6', rect(16, 950, 358, 150)], ['c7', rect(16, 1112, 358, 150)], ['c8', rect(16, 1274, 358, 150)],
  ])
  const board = { queue: ['c1', 'c2', 'c3', 'c4'], today: ['c5', 'c6', 'c7', 'c8'] }
  const slotRect = (id: string) => slots.get(id) ?? null

  it('lands a card thrown down out of Queue at the top of Today, the end nearer the hand', () => {
    expect(findAimTarget(phoneBoard(), board, slotRect, { x: 200, y: 600 }, { x: 210, y: 1300 }, 'c2'))
      .toEqual({ col: 'today', index: 0, before: 'c5' })
  })

  it('keeps a short throw within Queue level with the hand', () => {
    expect(findAimTarget(phoneBoard(), board, slotRect, { x: 200, y: 300 }, { x: 205, y: 500 }, 'c1'))
      .toEqual({ col: 'queue', index: 1, before: 'c3' })
  })
})
