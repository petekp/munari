// Follow press — one press of one pointer, from the event that starts it to its end.
//
// The law: every press ends exactly once, and nothing of it is left after: no
// listener, no pointer capture. A release the browser never sends ends it too.
//
// The fault: demos that waited for `pointerup` themselves left the card on the
// pointer after the context menu or another tab took the release (found by
// reading 14 lab files, 2026-12-26).
//
// Ownership: onPressLost knows when a release is lost, and relay.ts which
// events the library sent. The caller decides what starts a press, and what a
// move and an end mean.

import { onPressLost } from './lostPress'
import { isRelayed } from './relay'

/** A press being followed. */
export interface FollowedPress {
  /** Captures the pointer on `element` until the press ends. Does nothing for a press forwarded into a Surface. */
  capture(element: Element): void
  /** Ends the press with no release. Does nothing once it has ended. */
  cancel(): void
}

export interface PressFollower {
  /** Each move of the pointer while the button that started the press is held. */
  move?(event: PointerEvent): void
  /** Called once. `release` is the event that let go, or null when the press was lost or cancelled. */
  end(release: PointerEvent | null): void
}

/**
 * Follows the press that `start` began until the button comes up or the press is
 * lost: the window loses focus, the page is hidden, or a context menu takes the
 * release. Call it from a `pointerdown` handler. A component calls `cancel()` when
 * it unmounts.
 *
 * `start` may be an event Munari forwarded into a Surface. Its position is then the
 * content's, while `move` and `end` get the browser's own events, in the page. They
 * run before the page's other handlers for the same event.
 *
 * In Safari, when a context menu opens during a drag and the button stays down, the
 * release can arrive as null.
 */
export function followPress(start: PointerEvent, follower: PressFollower): FollowedPress {
  const { pointerId, button } = start
  const view = start.view ?? window
  // `buttons` gives the middle button 4 and the right one 2, the reverse of `button`.
  const heldBit = [1, 4, 2][button] ?? 1 << button
  // In Safari an element that held the pointer when the menu opened gets the page's
  // next click (platform.md #57), so such a press captures at its first drag move.
  let mayOpenMenu = button === 2 || start.ctrlKey
  let isReleaseDue = false
  let captor: Element | null = null
  const listening = new AbortController()
  const { signal } = listening

  const finish = (release: PointerEvent | null) => {
    if (signal.aborted) return
    listening.abort()
    stopLost()
    if (captor?.hasPointerCapture(pointerId)) captor.releasePointerCapture(pointerId)
    follower.end(release)
  }
  const cancel = () => finish(null)
  const holdPointer = () => {
    if (!captor || mayOpenMenu) return
    try {
      captor.setPointerCapture(pointerId)
    } catch {
      // The pointer is gone or the element left the page. The window still hears the press.
    }
  }

  const stopLost = onPressLost(cancel, view.document)
  // At the window, because the pointer gates stop a claimed press's events at the document.
  const listen = (type: 'pointermove' | 'pointerdown' | 'pointerup' | 'pointercancel', heard: (event: PointerEvent) => void) => {
    view.addEventListener(type, (event) => {
      if (event.isTrusted && event.pointerId === pointerId) heard(event)
    }, { capture: true, signal })
  }
  listen('pointermove', (event) => {
    if (isReleaseDue) return cancel()
    const isHeld = (event.buttons & heldBit) !== 0
    // With another button still down, the browser reports this one's release as a move.
    if (!isHeld && event.button === button) return finish(event)
    if (!isHeld) {
      // Safari sends one such move just before the `pointerup` of a fast click. The next event tells.
      isReleaseDue = true
      return
    }
    if (mayOpenMenu && event.button === -1) {
      mayOpenMenu = false
      holdPointer()
    }
    follower.move?.(event)
  })
  listen('pointerup', finish)
  listen('pointercancel', cancel)
  // The browser sends this only once every button is up, so the release was lost.
  listen('pointerdown', cancel)

  return {
    capture(element) {
      if (signal.aborted || isRelayed(start)) return
      captor = element
      holdPointer()
    },
    cancel,
  }
}
