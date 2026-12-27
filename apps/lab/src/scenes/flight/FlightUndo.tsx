// Flight undo — the cards deleted from the board, newest first, and the bar
// that brings back the ones deleted since it opened.
//
// A delete cannot be cancelled once it starts, and without a renderer it
// commits at the press, so Undo is what lets a stray press be taken back
// (WCAG 2.5.2). Undo restores the newest delete first. A card goes back
// before the card that followed it, which keeps the order right when several
// cards were deleted together; failing that, after the card before it, and
// failing both, at its old position. The bar closes UNDO_MS after the last
// delete or undo, and stays open while the pointer or keyboard focus is on
// it; an undo past the deletes it opened for closes it. Control Z, or
// Command Z on Apple devices, restores the last deleted card whether or not
// the bar is open, so a keyboard user who cannot reach the bar in time loses
// nothing (WCAG 2.2.1). Moves are not undone.
//
// Flight.tsx owns the board and when a card is deleted. This module owns
// what a restore puts back and where, and where focus goes after it.

import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type Dispatch, type MouseEvent, type RefObject, type SetStateAction } from 'react'
import { closestFrom } from '../../lib/dom'
import { COLS, START, seedCards, type Card, type ColId } from './FlightCardBody'
import type { AirborneView } from './flightAirborne'
import type { Flight } from './flightDriver'
import './flightUndo.css'

// Long enough to read the title and reach Undo; the bar holds while in use.
export const UNDO_MS = 8000

export interface DeletedCard {
  readonly card: Card
  readonly flight?: Flight
  readonly column: ColId
  readonly position: number
  readonly nextId: string | null
  readonly previousId: string | null
}

type Board = Readonly<Record<ColId, readonly string[]>>

// Deletes that commit in one batch share the board of the last render, so
// each is recorded without the cards committed before it. Recorded against
// that board, Undo puts a card beside a neighbour that is itself still gone.
export function recordDeleted(card: Card, board: Board, committedEarlier: ReadonlySet<string> = new Set()): DeletedCard | null {
  for (const { id: column } of COLS) {
    const list = board[column].filter((id) => id === card.id || !committedEarlier.has(id))
    const position = list.indexOf(card.id)
    if (position < 0) continue
    return { card, column, position, nextId: list[position + 1] ?? null, previousId: list[position - 1] ?? null }
  }
  return null
}

export function restoreTo(board: Board, deleted: DeletedCard) {
  const next = { queue: [...board.queue], today: [...board.today] } satisfies Record<ColId, string[]>
  if (next.queue.includes(deleted.card.id) || next.today.includes(deleted.card.id)) return next
  const list = next[deleted.column]
  const nextAt = deleted.nextId ? list.indexOf(deleted.nextId) : -1
  const previousAt = deleted.previousId ? list.indexOf(deleted.previousId) : -1
  const at = nextAt >= 0 ? nextAt : previousAt >= 0 ? previousAt + 1 : Math.min(deleted.position, list.length)
  list.splice(at, 0, deleted.card.id)
  return next
}

// The stack lives in a ref so that two undos in one task each take their own
// entry; state only tells React what to draw.
export function useUndoStack() {
  const stack = useRef<readonly DeletedCard[]>([])
  const [latest, setLatest] = useState<DeletedCard | null>(null)
  const [shown, setShown] = useState(false)
  const [held, setHeld] = useState(false)
  const [opened, setOpened] = useState(0)
  const barFrom = useRef(0)
  const barOpen = useRef(false)

  const publish = useCallback(() => {
    barOpen.current = stack.current.length > barFrom.current
    setLatest(stack.current.at(-1) ?? null)
    setShown(barOpen.current)
    setOpened((n) => n + 1)
  }, [])
  const push = useCallback((entry: DeletedCard) => {
    if (!barOpen.current) barFrom.current = stack.current.length
    stack.current = [...stack.current, entry]
    publish()
  }, [publish])
  const pop = useCallback((): DeletedCard | null => {
    const last = stack.current.at(-1) ?? null
    if (last) {
      stack.current = stack.current.slice(0, -1)
      if (!barOpen.current) barFrom.current = stack.current.length
      publish()
    }
    return last
  }, [publish])
  const clear = useCallback(() => {
    stack.current = []
    barFrom.current = 0
    publish()
  }, [publish])

  useEffect(() => {
    if (!shown || held) return
    const timer = window.setTimeout(() => {
      barOpen.current = false
      setShown(false)
    }, UNDO_MS)
    return () => window.clearTimeout(timer)
  }, [shown, held, opened])

  return { latest: shown ? latest : null, barOpen: () => barOpen.current, push, pop, clear, setHeld }
}

const UNDO_KEY = /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? 'Command Z' : 'Control Z'
const typingIn = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

/** Undo and Restore for the board: what Flight's delete records, and what its bar and empty board do. */
export function useBoardUndo({ board, setCards, setBoard, snapshot, slots, announce, finishCarry, views, unfold }: {
  board: Board
  setCards: Dispatch<SetStateAction<Record<string, Card>>>
  setBoard: Dispatch<SetStateAction<Record<ColId, string[]>>>
  snapshot: () => void
  slots: ReadonlyMap<string, HTMLElement>
  announce: (text: string) => void
  views: Readonly<Record<string, AirborneView>>
  unfold: (flight: Flight) => void
  finishCarry: RefObject<(() => void) | null>
}) {
  const { push, pop, clear, barOpen, latest, setHeld } = useUndoStack()
  const focusRestored = useRef<string | null>(null)
  const deletedTogether = useRef<string[]>([])

  // Deletes that commit together are announced together, or the last would
  // replace the others in the live region.
  const rememberDeleted = (card: Card | undefined, before: Board, committedEarlier: ReadonlySet<string>, flight?: Flight) => {
    const deleted = card ? recordDeleted(card, before, committedEarlier) : null
    if (!deleted) return
    push(flight ? { ...deleted, flight } : deleted)
    deletedTogether.current.push(deleted.card.title)
    announce(`${deletedTogether.current.join(', ')} deleted. ${UNDO_KEY} undoes.`)
  }
  useLayoutEffect(() => {
    deletedTogether.current = []
  }, [board])

  // Focus stays on Undo only for the keyboard's next Undo. A pointer's
  // Undo, Control Z, and the Undo that closes the bar move it to the
  // restored card, so the bar never closes with focus inside it.
  const undoDelete = (fromKeyboardBar: boolean) => {
    const deleted = pop()
    if (!deleted) return
    finishCarry.current?.()
    snapshot()
    setCards((prev) => ({ ...prev, [deleted.card.id]: deleted.card }))
    setBoard((prev) => restoreTo(prev, deleted))
    if (deleted.flight) unfold(deleted.flight)
    announce(`${deleted.card.title} restored.`)
    focusRestored.current = fromKeyboardBar && barOpen() ? null : deleted.card.id
  }

  const undoFromKey = useEffectEvent((e: KeyboardEvent) => {
    const undoKey = e.key.toLowerCase() === 'z' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey
    if (!undoKey || e.defaultPrevented || closestFrom(e.target, typingIn)) return
    e.preventDefault()
    undoDelete(false)
  })
  useEffect(() => {
    window.addEventListener('keydown', undoFromKey)
    return () => window.removeEventListener('keydown', undoFromKey)
  }, [])

  const restoreBoard = () => {
    clear()
    setCards(seedCards())
    setBoard({ ...START })
    announce('Board restored.')
    focusRestored.current = START.queue[0] ?? null
  }

  // A restored card's content reaches its new slot through the card's page
  // target after this commit, so focus waits for its ✕ to arrive, and the
  // card stays the target until it does, through any commit in between.
  useLayoutEffect(() => {
    const id = focusRestored.current
    if (!id) return
    const slot = slots.get(id)
    if (!slot) return
    if (views[id]) {
      slot.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
      const focusMoved = () => {
        if (focusRestored.current === id) focusRestored.current = null
      }
      document.addEventListener('focusin', focusMoved, { once: true })
      return () => document.removeEventListener('focusin', focusMoved)
    }
    const focusDelete = () => {
      const control = slot.querySelector<HTMLElement>('.l14-del')
      if (!control) return false
      if (focusRestored.current === id) focusRestored.current = null
      control.focus({ preventScroll: true })
      control.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
      return true
    }
    if (focusDelete()) return
    const arrival = new MutationObserver(() => {
      if (focusDelete()) arrival.disconnect()
    })
    arrival.observe(slot, { childList: true, subtree: true })
    return () => arrival.disconnect()
  }, [board, slots, views])

  return { rememberDeleted, restoreBoard, undoBar: { latest, onUndo: (e: MouseEvent<HTMLButtonElement>) => undoDelete(e.detail === 0), setHeld } }
}

// A pointer's press focuses the button too, but only keyboard focus holds the
// bar: after a click, the pointer leaving is what lets the bar close.
export function UndoBar({ latest, onUndo, setHeld }: {
  latest: DeletedCard | null
  onUndo: (e: MouseEvent<HTMLButtonElement>) => void
  setHeld: (held: boolean) => void
}) {
  const bar = useRef<HTMLDivElement>(null)
  const pointerIn = useRef(false)
  const titleId = useId()
  const update = () => setHeld(pointerIn.current || Boolean(bar.current?.querySelector(':focus-visible')))
  useEffect(() => {
    if (!latest) {
      pointerIn.current = false
      setHeld(false)
    }
  }, [latest, setHeld])
  if (!latest) return null
  return (
    <div
      className="l14-undo"
      data-above-scene=""
      ref={bar}
      onPointerEnter={() => { pointerIn.current = true; update() }}
      onPointerLeave={() => { pointerIn.current = false; update() }}
      onFocus={update}
      onBlur={() => queueMicrotask(update)}
    >
      <span id={titleId}>Deleted “{latest.card.title}”</span>
      <button type="button" aria-describedby={titleId} onClick={onUndo}>Undo</button>
    </div>
  )
}

export function EmptyBoard({ onRestore }: { onRestore: () => void }) {
  return (
    <li className="l14-empty">
      <span>Every card is gone.</span>
      <button type="button" onClick={onRestore}>Restore the board</button>
    </li>
  )
}
