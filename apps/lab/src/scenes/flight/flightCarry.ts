// The plain carry — how a resting card moves when the renderer cannot lift it.
//
// The card stays in the page and follows the hand by a transform, and the
// board reorders under it. As on the scene path, the board reorders only once
// the hand has travelled FLIGHT_TAP_DISTANCE: a still press that drifts a few
// pixels moved that card (gate:degraded, 2026-12-15: a 5 px drift during a
// 400 ms press reordered Today). A short still press is a tap instead, and floats the card once a
// renderer is ready. The board holds the pointer's capture for the whole
// carry, so a release anywhere ends it, and Escape lets go where the card is.
//
// Flight.tsx owns the board and decides when a carry starts. This module owns
// the carry's listeners and the carried card's transform.

import type { PointerEvent as ReactPointerEvent } from 'react'
import { COLS, type ColId } from './FlightCardBody'
import { FLIGHT_TAP_DISTANCE, isFlightTap, type PendingDrop, type PendingTap } from './flightGestures'

/** A resting card dragged across the board by the pointer. */
export interface Carry {
  id: string
  /** False once another input, such as a key or a second press, means the press is no tap. */
  tapArmed: boolean
  /** True once the hand has travelled FLIGHT_TAP_DISTANCE. */
  dragged: boolean
  /** The hand, in client coordinates. */
  px: number
  py: number
  x: number
  y: number
  tx: number
  ty: number
  el: HTMLElement | null
}

type Ref<T> = { current: T }

interface Box {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

/** A column's on-screen box: its whole section, header included. */
export interface ColumnBox {
  readonly col: ColId
  readonly box: Box
}

// A point 24 px past a column's side still drops into it, so a card carried
// over the column's edge is not lost.
const COLUMN_SIDE_REACH_PX = 24

export function columnBoxes(boardEl: HTMLElement | null): ColumnBox[] {
  const boxes: ColumnBox[] = []
  for (const { id: col } of COLS) {
    const section = boardEl?.querySelector(`[data-col="${col}"]`)
    if (section) boxes.push({ col, box: section.getBoundingClientRect() })
  }
  return boxes
}

// The column a point drops into: of the columns level with it across, the
// nearest one up or down. Side by side only one column is level with any
// point; stacked on a phone both are, and the height picks.
export function columnAt(columns: readonly ColumnBox[], x: number, y: number): ColId | null {
  let found: ColId | null = null
  let nearest = Infinity
  for (const { col, box } of columns) {
    if (x < box.left - COLUMN_SIDE_REACH_PX || x > box.right + COLUMN_SIDE_REACH_PX) continue
    const distance = Math.max(box.top - y, 0, y - box.bottom)
    if (distance < nearest) {
      nearest = distance
      found = col
    }
  }
  return found
}

// The slot a point drops into: before the first card in the column under the
// point whose middle is below `slotY`, counted without the carried card.
export function findDropTarget(
  boardEl: HTMLElement | null,
  board: Readonly<Record<ColId, readonly string[]>>,
  slotRect: (id: string) => DOMRect | null,
  x: number,
  y: number,
  id: string,
  slotY = y,
): PendingDrop<ColId> | null {
  const col = columnAt(columnBoxes(boardEl), x, y)
  if (!col) return null
  const list = board[col]
  let index = list.length
  for (let i = 0; i < list.length; i++) {
    const sr = slotRect(list[i])
    if (sr && slotY < sr.top + sr.height / 2) {
      index = i
      break
    }
  }
  const from = list.indexOf(id)
  if (from >= 0 && index > from) index--
  return { col, index, before: list.filter((other) => other !== id)[index] ?? null }
}

/** Where a waiting drop lands in its column as the board stands now. */
export function slotIndex(list: readonly string[], drop: PendingDrop<ColId>, id: string): number {
  const rest = list.filter((other) => other !== id)
  const before = drop.before === null ? rest.length : rest.indexOf(drop.before)
  return before >= 0 ? before : Math.min(drop.index, rest.length)
}

// The slot a thrown card lands in. The throw picks the column: the one the
// release carries the card to. The slot in it is the one level with the hand
// at release, so a quick drag within a column lands where the hand lets go
// instead of several slots past it. A card let go over a column stays on the
// board: an aim past the board's edge or into the gap between columns takes
// the nearest column. A card let go off the board lands only where its aim
// reaches a column, and otherwise goes home. With the columns stacked, a
// throw into the other column lands at the end nearer the hand.
export function findAimTarget(
  boardEl: HTMLElement | null,
  board: Readonly<Record<ColId, readonly string[]>>,
  slotRect: (id: string) => DOMRect | null,
  release: { readonly x: number; readonly y: number },
  aim: { readonly x: number; readonly y: number },
  id: string,
): PendingDrop<ColId> | null {
  const columns = columnBoxes(boardEl)
  const overBoard = columnAt(columns, release.x, release.y) !== null
  let x = aim.x
  let y = aim.y
  if (overBoard) {
    let nearest = Infinity
    for (const { box } of columns) {
      const inX = Math.min(box.right, Math.max(box.left, aim.x))
      const inY = Math.min(box.bottom, Math.max(box.top, aim.y))
      const distance = Math.hypot(inX - aim.x, inY - aim.y)
      if (distance < nearest) {
        nearest = distance
        x = inX
        y = inY
      }
    }
  }
  return findDropTarget(boardEl, board, slotRect, x, y, id, release.y)
}

export function placeCarried(c: Carry, el: HTMLElement | null | undefined): void {
  if (!el) return
  if (el !== c.el) {
    c.el?.classList.remove('l14-carrying')
    c.el?.style.removeProperty('transform')
    el.classList.add('l14-carrying')
    c.el = el
    c.tx = 0
    c.ty = 0
  }
  const at = el.getBoundingClientRect()
  c.tx += c.x - at.left
  c.ty += c.y - at.top
  el.style.transform = `translate(${c.tx}px, ${c.ty}px)`
}

export interface PlainCarry {
  readonly id: string
  readonly event: ReactPointerEvent<HTMLElement>
  readonly carry: Ref<Carry | null>
  readonly finishCarry: Ref<(() => void) | null>
  /** The board, which already holds the pointer's capture. */
  readonly board: HTMLElement
  readonly place: () => void
  readonly step: (x: number, y: number, id: string) => void
  readonly onTap: (tap: PendingTap) => void
}

export function startPlainCarry({ id, event: e, carry, finishCarry, board, place, step, onTap }: PlainCarry): void {
  const card = e.currentTarget
  const rect = card.getBoundingClientRect()
  const { clientX, clientY, pointerId } = e
  const grabX = clientX - rect.left
  const grabY = clientY - rect.top
  const downAt = performance.now()
  const distanceFromPress = (ev: PointerEvent) => Math.hypot(ev.clientX - clientX, ev.clientY - clientY)
  let raf = 0
  e.preventDefault()
  card.classList.add('l14-carrying')
  carry.current = { id, tapArmed: true, dragged: false, px: clientX, py: clientY, x: rect.left, y: rect.top, tx: 0, ty: 0, el: card }

  const frame = () => {
    place()
    raf = requestAnimationFrame(frame)
  }
  raf = requestAnimationFrame(frame)

  const onMove = (ev: PointerEvent) => {
    if (!ev.isTrusted || ev.pointerId !== pointerId) return
    const c = carry.current
    if (!c) return
    if (distanceFromPress(ev) >= FLIGHT_TAP_DISTANCE) c.dragged = true
    c.px = ev.clientX
    c.py = ev.clientY
    c.x = ev.clientX - grabX
    c.y = ev.clientY - grabY
    if (c.dragged) step(ev.clientX, ev.clientY, id)
  }
  const finish = () => {
    if (finishCarry.current !== finish) return
    finishCarry.current = null
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onDone, true)
    window.removeEventListener('pointercancel', onDone, true)
    window.removeEventListener('lostpointercapture', onDone, true)
    window.removeEventListener('keydown', onKey)
    if (board.hasPointerCapture(pointerId)) board.releasePointerCapture(pointerId)
    cancelAnimationFrame(raf)
    const el = carry.current?.el
    carry.current = null
    el?.classList.remove('l14-carrying')
    el?.style.removeProperty('transform')
  }
  const onDone = (ev: PointerEvent) => {
    if (!ev.isTrusted || ev.pointerId !== pointerId) return
    if (ev.type === 'lostpointercapture' && ev.target !== board) return
    const released = ev.type === 'pointerup'
    const dragged = carry.current?.dragged === true || distanceFromPress(ev) >= FLIGHT_TAP_DISTANCE
    const tapped = released && !dragged && carry.current?.tapArmed === true &&
      isFlightTap(distanceFromPress(ev), performance.now() - downAt)
    if (released && dragged) step(ev.clientX, ev.clientY, id)
    finish()
    if (tapped) onTap({ id, x: grabX, y: grabY })
  }
  // Escape lets go, as it does for a card in flight. The carry has
  // reordered the board as it moved, so the card stays where it is.
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') finish()
  }
  finishCarry.current = finish
  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onDone, true)
  window.addEventListener('pointercancel', onDone, true)
  window.addEventListener('lostpointercapture', onDone, true)
  window.addEventListener('keydown', onKey)
}
