import { describe, expect, it } from 'vitest'
import { slotIndex } from './flightCarry'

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
