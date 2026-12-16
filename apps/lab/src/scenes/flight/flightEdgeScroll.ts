// Flight's edge scroll — the board scrolls while a dragged card is held near its edge.
//
// The loop runs only while a hand is in an edge zone. A trusted pointermove
// wakes it for a frame, after every listener has taken the move, and it runs
// while some hand stays in a zone; it also waits out a dragged card the scene
// has not yet taken. Of several hands, the one deepest in a zone drives it.
// After each scroll it re-aims every hand's card at the slot now under the
// still hand, because no pointermove arrives to do it, and puts a plainly
// carried card back under its hand, because the scroll moved it with the
// board. Speeds are flightEdgeScrollLaw.ts's. Scrolling by whole pixels and
// keeping the fraction lets the slow start of the ramp move the board at all.
//
// The loop stops at the bottom of the board's own layout. A carried card's
// transform adds scrollable overflow (CSS Transforms 1, "The Transform
// Rendering Model"), and the carry moves it down with each scroll, so
// stopping where the scroller stops would scroll on past the last slot and
// jump back on release.
//
// Flight.tsx says which card a hand drags and how to re-aim it, for the scene
// hold and the plain carry alike. This module owns the loop.

import { useEffect, type RefObject } from 'react'
import { placeCarried, type Carry } from './flightCarry'
import type { Flight } from './flightDriver'
import { edgeScrollRamp, edgeScrollSpeed } from './flightEdgeScrollLaw'
import { hasDragged } from './flightGestures'

/** A hand dragging a card, in client coordinates. */
export interface EdgeHand {
  readonly id: string
  readonly x: number
  readonly y: number
  /** False while the scene has not yet taken a card the hand has dragged. */
  readonly ready: boolean
}

// A frame longer than this, such as the first after a hidden tab, scrolls as
// if it were this long, so the board does not jump.
const LONGEST_FRAME_MS = 50
// A device pixel at Chrome's 25 % minimum zoom is 4 CSS px. Distance a step
// could not land waits up to a few of them; past that the scroller has
// reached the last offset it can show.
const MOST_PENDING_PX = 16

/** The furthest the scroller's own content lets it scroll, leaving out transforms. */
function layoutScrollLimit(scroller: HTMLElement): number {
  let bottom = 0
  for (const child of scroller.children) {
    if (child instanceof HTMLElement && child.offsetParent === scroller) bottom = Math.max(bottom, child.offsetTop + child.offsetHeight)
  }
  return Math.max(0, bottom - scroller.clientHeight)
}

export function attachEdgeScroll(
  scroller: HTMLElement,
  hands: () => readonly EdgeHand[],
  reaim: (hand: EdgeHand) => void,
): () => void {
  let raf = 0
  let enteredAt = -1
  let direction = 0
  let last = 0
  let remainder = 0
  const frame = (now: number) => {
    raf = 0
    const all = hands()
    if (!all.length) {
      enteredAt = -1
      return
    }
    const box = scroller.getBoundingClientRect()
    let speed = 0
    for (const h of all) {
      const s = h.ready ? edgeScrollSpeed(h.y, box.top, box.bottom) : 0
      if (Math.abs(s) > Math.abs(speed)) speed = s
    }
    if (speed === 0) {
      enteredAt = -1
      if (all.some((h) => !h.ready)) raf = requestAnimationFrame(frame)
      return
    }
    if (enteredAt < 0 || Math.sign(speed) !== direction) {
      direction = Math.sign(speed)
      enteredAt = now
      last = now
      remainder = 0
    }
    remainder += speed * edgeScrollRamp(now - enteredAt) * Math.min(now - last, LONGEST_FRAME_MS) / 1000
    last = now
    const before = scroller.scrollTop
    const limit = layoutScrollLimit(scroller)
    // At the end the loop keeps watching: a second hand at the other edge
    // scrolls once the first lets go, and a still finger sends no move.
    if (speed > 0 ? before >= limit - 0.5 : before <= 0) {
      enteredAt = -1
      raf = requestAnimationFrame(frame)
      return
    }
    const whole = Math.trunc(remainder)
    if (whole) {
      scroller.scrollTop = Math.min(before + whole, Math.max(before, limit))
      // Zoomed out, the scroller lands on device pixels, so a step travels
      // more or less than asked; the fraction carries the difference.
      remainder = Math.max(-MOST_PENDING_PX, Math.min(MOST_PENDING_PX, remainder - (scroller.scrollTop - before)))
      if (scroller.scrollTop !== before) for (const h of all) if (h.ready) reaim(h)
    }
    raf = requestAnimationFrame(frame)
  }
  const onMove = (e: PointerEvent) => {
    if (e.isTrusted && !raf) raf = requestAnimationFrame(frame)
  }
  window.addEventListener('pointermove', onMove, true)
  return () => {
    window.removeEventListener('pointermove', onMove, true)
    cancelAnimationFrame(raf)
  }
}

/**
 * The board's edge scroll: the hand of a plain carry, or of a card the scene
 * holds, once it has dragged.
 */
export function useFlightEdgeScroll(
  scroller: RefObject<HTMLElement | null>,
  flights: ReadonlyMap<string, Flight>,
  carry: RefObject<Carry | null>,
  sceneHolds: (id: string) => boolean,
  reaim: (x: number, y: number, id: string) => void,
): void {
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const hands = (): EdgeHand[] => {
      const c = carry.current
      if (c) return c.dragged ? [{ id: c.id, x: c.px, y: c.py, ready: true }] : []
      const held: EdgeHand[] = []
      for (const f of flights.values()) {
        if (f.mode === 'held' && f.pointerId !== null && hasDragged(f)) held.push({ id: f.id, x: f.px, y: f.py, ready: sceneHolds(f.id) })
      }
      return held
    }
    return attachEdgeScroll(el, hands, (h) => {
      reaim(h.x, h.y, h.id)
      const c = carry.current
      if (c) placeCarried(c, c.el)
    })
  }, [scroller, flights, carry, sceneHolds, reaim])
}
