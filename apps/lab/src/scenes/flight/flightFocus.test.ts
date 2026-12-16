// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { focusAfterDelete, rememberFocusedDelete } from './flightFocus'

const BOARD = { queue: ['c1', 'c2', 'c4'], today: ['c3', 'c5'] }

function focusDeleteOf(id: string): void {
  const card = document.createElement('div')
  card.className = 'l14-card'
  card.dataset.card = id
  const button = document.createElement('button')
  card.append(button)
  document.body.append(card)
  button.focus()
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('focus after cards deleted from the keyboard', () => {
  it('moves on for each card when two crumple at once', () => {
    const deletes = new Set<string>()
    focusDeleteOf('c1')
    rememberFocusedDelete(deletes, 'c1', false)
    focusDeleteOf('c4')
    rememberFocusedDelete(deletes, 'c4', false)
    const leaving = (id: string) => deletes.has(id)
    expect(focusAfterDelete('c1', deletes, BOARD, leaving)).toEqual({ next: 'c2', column: 'queue' })
    expect(focusAfterDelete('c4', deletes, BOARD, leaving)).toEqual({ next: 'c2', column: 'queue' })
  })

  it('passes over a neighbour that is leaving too', () => {
    const deletes = new Set(['c1'])
    expect(focusAfterDelete('c1', deletes, BOARD, (id) => id === 'c2')).toEqual({ next: 'c4', column: 'queue' })
  })

  it('leaves focus alone for a card deleted by a press', () => {
    const deletes = new Set<string>()
    focusDeleteOf('c3')
    rememberFocusedDelete(deletes, 'c3', true)
    expect(focusAfterDelete('c3', deletes, BOARD, () => false)).toBeNull()
  })
})
