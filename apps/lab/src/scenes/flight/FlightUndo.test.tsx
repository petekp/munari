// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SEED } from './FlightCardBody'
import { UNDO_MS, recordDeleted, restoreTo, useUndoStack } from './FlightUndo'

const card = (id: string) => {
  const found = SEED.find((c) => c.id === id)
  if (!found) throw new Error(`no seed card ${id}`)
  return found
}

describe('restoreTo', () => {
  it('puts two cards deleted together back in their order, newest first', () => {
    const board = { queue: ['c1', 'c2', 'c3', 'c4'], today: ['c5'] }
    const second = recordDeleted(card('c2'), board)
    const third = recordDeleted(card('c3'), board)
    if (!second || !third) throw new Error('cards not on the board')
    let after = { queue: ['c1', 'c4'], today: ['c5'] }
    after = restoreTo(after, third)
    after = restoreTo(after, second)
    expect(after.queue).toEqual(['c1', 'c2', 'c3', 'c4'])
  })

  it('puts cards committed in one batch out of order back in their order', () => {
    const board = { queue: ['c1', 'c2', 'c3', 'c4'], today: [] }
    const committed = new Set<string>()
    const deletes = ['c1', 'c3', 'c2'].map((id) => {
      committed.add(id)
      const entry = recordDeleted(card(id), board, committed)
      if (!entry) throw new Error(`${id} not on the board`)
      return entry
    })
    const emptyToday: string[] = []
    let after = { queue: ['c4'], today: emptyToday }
    for (const entry of deletes.reverse()) after = restoreTo(after, entry)
    expect(after.queue).toEqual(['c1', 'c2', 'c3', 'c4'])
  })

  it('goes after the card before it when the card after it has moved away', () => {
    const deleted = recordDeleted(card('c2'), { queue: ['c1', 'c2', 'c3'], today: [] })
    if (!deleted) throw new Error('card not on the board')
    expect(restoreTo({ queue: ['c4', 'c1'], today: ['c3'] }, deleted).queue).toEqual(['c4', 'c1', 'c2'])
  })

  it('leaves the board as it is when the card is already back on it', () => {
    const deleted = recordDeleted(card('c2'), { queue: ['c1', 'c2', 'c3'], today: [] })
    if (!deleted) throw new Error('card not on the board')
    expect(restoreTo({ queue: ['c1', 'c2', 'c3'], today: [] }, deleted).queue).toEqual(['c1', 'c2', 'c3'])
  })

  it('falls back to its old position when both neighbours have moved away', () => {
    const deleted = recordDeleted(card('c2'), { queue: ['c1', 'c2', 'c3'], today: [] })
    if (!deleted) throw new Error('card not on the board')
    expect(restoreTo({ queue: ['c4', 'c5', 'c6'], today: ['c1', 'c3'] }, deleted).queue).toEqual(['c4', 'c2', 'c5', 'c6'])
  })
})

describe('useUndoStack', () => {
  let root: Root | null = null
  afterEach(() => {
    act(() => root?.unmount())
    root = null
    vi.useRealTimers()
  })

  function mount() {
    let rendered: ReturnType<typeof useUndoStack> | null = null
    function Probe() {
      rendered = useUndoStack()
      return null
    }
    root = createRoot(document.createElement('div'))
    act(() => root?.render(createElement(Probe)))
    return () => {
      if (!rendered) throw new Error('the probe did not render')
      return rendered
    }
  }

  const deleted = (id: string) => {
    const entry = recordDeleted(card(id), { queue: ['c1', 'c2', 'c3'], today: [] })
    if (!entry) throw new Error('card not on the board')
    return entry
  }

  it('closes the bar once the last delete is older than UNDO_MS, and an undo restarts the wait', () => {
    vi.useFakeTimers()
    const stack = mount()
    act(() => stack().push(deleted('c1')))
    act(() => stack().push(deleted('c2')))
    act(() => vi.advanceTimersByTime(UNDO_MS - 100))
    act(() => { stack().pop() })
    act(() => vi.advanceTimersByTime(UNDO_MS - 100))
    expect(stack().latest?.card.id).toBe('c1')
    act(() => vi.advanceTimersByTime(200))
    expect(stack().latest).toBeNull()
  })

  it('keeps the bar open while it is held, and closes UNDO_MS after it is let go', () => {
    vi.useFakeTimers()
    const stack = mount()
    act(() => stack().push(deleted('c1')))
    act(() => stack().setHeld(true))
    act(() => vi.advanceTimersByTime(UNDO_MS * 3))
    expect(stack().latest?.card.id).toBe('c1')
    act(() => stack().setHeld(false))
    act(() => vi.advanceTimersByTime(UNDO_MS - 100))
    expect(stack().latest?.card.id).toBe('c1')
    act(() => vi.advanceTimersByTime(200))
    expect(stack().latest).toBeNull()
  })

  it('reopens for a delete after it closed and closes again once that delete is undone', () => {
    vi.useFakeTimers()
    const stack = mount()
    act(() => stack().push(deleted('c1')))
    act(() => vi.advanceTimersByTime(UNDO_MS + 100))
    act(() => stack().push(deleted('c2')))
    expect(stack().latest?.card.id).toBe('c2')
    act(() => { stack().pop() })
    expect(stack().latest).toBeNull()
    expect(stack().pop()?.card.id).toBe('c1')
  })

  it('keeps its deletes after the bar closes, and two undos in one task take two of them', () => {
    vi.useFakeTimers()
    const stack = mount()
    act(() => stack().push(deleted('c1')))
    act(() => stack().push(deleted('c2')))
    act(() => vi.advanceTimersByTime(UNDO_MS + 100))
    expect(stack().latest).toBeNull()
    const undone: (string | undefined)[] = []
    act(() => {
      undone.push(stack().pop()?.card.id)
      undone.push(stack().pop()?.card.id)
    })
    expect(undone).toEqual(['c2', 'c1'])
    expect(stack().latest).toBeNull()
  })
})
