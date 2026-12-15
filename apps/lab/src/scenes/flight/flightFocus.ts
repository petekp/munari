// Flight focus — where keyboard focus goes after a delete or a Move.
//
// Only a keyboard delete moves focus on, to the next card's ✕, or to the
// column heading when the column empties. A pointer delete leaves focus where
// the pointer put it. The lift takes focus off the card, and removing the
// card drops any focus left in it, so focus on the page body moves on once
// the board has re-rendered. Focus a press put somewhere else stays there,
// and a press that moved no focus, such as one on another card's title
// during the crumple, does not stop the move (gate:lab-interactions,
// 2026-12-15: forgetting the keyboard delete on every press left focus on the
// page body). A moved card keeps focus on its Move control once the board
// has re-rendered it.
//
// Flight.tsx owns when a delete or a move happens. This module owns the
// focus decision and the focus call.

import type { PointerEvent as ReactPointerEvent } from 'react'
import { closestFrom } from '../../lib/dom'
import { COLS, type ColId } from './FlightCardBody'

type Ref<T> = { current: T }

export interface DeleteFocus {
  readonly next: string | null
  readonly column: ColId
}

export function rememberFocusedDelete(focusedDelete: Ref<string | null>, id: string, press: ReactPointerEvent | undefined): void {
  const focusInCard = closestFrom(document.activeElement, '.l14-card')?.getAttribute('data-card') === id
  focusedDelete.current = !press && focusInCard ? id : null
}

export function focusAfterDelete(
  id: string,
  focusedDelete: Ref<string | null>,
  board: Readonly<Record<ColId, readonly string[]>>,
): DeleteFocus | null {
  const keyboardDelete = focusedDelete.current === id
  focusedDelete.current = null
  if (!keyboardDelete) return null
  const column = COLS.map((c) => c.id).find((c) => board[c].includes(id))
  if (!column) return null
  const list = board[column]
  const at = list.indexOf(id)
  return { next: list[at + 1] ?? list[at - 1] ?? null, column }
}

export function restoreDeleteFocus(focus: DeleteFocus, slots: ReadonlyMap<string, HTMLElement>, board: HTMLElement | null): void {
  const focusLost = !document.activeElement || document.activeElement === document.body
  if (!focusLost) return
  const next = focus.next ? slots.get(focus.next)?.querySelector<HTMLElement>('.l14-del') : null
  const heading = board?.querySelector<HTMLElement>(`[data-col="${focus.column}"] h2`)
  ;(next ?? heading)?.focus({ preventScroll: true })
}

export function focusMovedCard(moveFocus: Ref<{ id: string } | null>, slots: ReadonlyMap<string, HTMLElement>): void {
  const focus = moveFocus.current
  if (!focus) return
  queueMicrotask(() => {
    if (moveFocus.current !== focus) return
    const slot = slots.get(focus.id)
    const control = slot?.querySelector<HTMLElement>('.l14-move summary')
    control?.focus({ preventScroll: true })
    Promise.allSettled((slot?.getAnimations() ?? []).map((animation) => animation.finished)).then(() => {
      if (moveFocus.current !== focus) return
      if (control === document.activeElement) {
        control?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
      }
      moveFocus.current = null
    })
  })
}
