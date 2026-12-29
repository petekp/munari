// Finger hold — tells a finger that takes hold of a sample from one that scrolls the page.
//
// The law: a finger that rests on a sample, or moves off sideways, takes hold of
// it, and the page stays still until it lets go. A finger that moves up or down
// at once scrolls. A second finger anywhere ends the hold, so a pinch still zooms.
//
// The browser chooses between a scroll and a drag from the first moves, and it
// ignores a listener added after the finger landed (decisions.md #131). So the
// sample hears every touch from the start, and refuses the scroll only once held.
//
// Ownership: this module says when a hold starts, moves and ends.
// materialsSample.tsx decides what a held sample does.

import { followPress, type FollowedPress } from '@petepetrash/munari/gpu'
import { FINGER_TRAVEL_PX } from '../../lib/fingerTravel'

export interface FingerPoint {
  readonly clientX: number
  readonly clientY: number
}

interface FingerHold {
  /** The finger took hold, or moved while it holds. */
  readonly hold: (at: FingerPoint) => void
  readonly end: () => void
}

/** As long as iOS waits before it hands a touch in a scrolling view to what lies under it. */
const REST_MS = 150

/** How long a tapped sample stays up. It is most of the way up by then. By eye. */
const TAP_SHOWS_MS = 160

/** Follows every finger that lands on `element`. The answer stops it. */
export function followFingerHold(element: HTMLElement, { hold, end }: FingerHold): () => void {
  const listening = new AbortController()
  const { signal } = listening
  let press: FollowedPress | null = null
  let isHeld = false
  let restTimer = 0
  let tapTimer = 0

  const settleTap = () => {
    if (tapTimer === 0) return
    clearTimeout(tapTimer)
    tapTimer = 0
    end()
  }
  const letGo = () => press?.cancel()
  const begin = (start: PointerEvent) => {
    letGo()
    settleTap()
    let last: FingerPoint = start
    const take = () => {
      clearTimeout(restTimer)
      isHeld = true
      hold(last)
    }
    restTimer = window.setTimeout(take, REST_MS)
    const pressing = new AbortController()
    window.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'touch') letGo()
    }, { capture: true, signal: pressing.signal })
    press = followPress(start, {
      move: (event) => {
        last = event
        if (isHeld) return hold(event)
        const across = Math.abs(event.clientX - start.clientX)
        const along = Math.abs(event.clientY - start.clientY)
        const isTravelling = Math.hypot(across, along) > FINGER_TRAVEL_PX
        if (!isTravelling) return
        if (across > along) take()
        else letGo()
      },
      end: (release) => {
        clearTimeout(restTimer)
        pressing.abort()
        press = null
        const isTap = release !== null && !isHeld
        if (isTap) {
          hold(last)
          tapTimer = window.setTimeout(settleTap, TAP_SHOWS_MS)
        } else if (isHeld) end()
        isHeld = false
      },
    })
  }

  element.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch' && event.isPrimary) begin(event)
  }, { signal })
  // A finger that catches the page mid-scroll keeps scrolling it, and script cannot refuse.
  element.addEventListener('touchstart', (event) => {
    if (!event.cancelable) letGo()
  }, { passive: false, signal })
  element.addEventListener('touchmove', (event) => {
    if (isHeld && event.cancelable) event.preventDefault()
  }, { passive: false, signal })
  // Safari zooms on two quick taps here in spite of the sample's touch-action (iOS 27.2 Simulator, 2026-12-29).
  element.addEventListener('touchend', (event) => {
    if (event.cancelable) event.preventDefault()
  }, { passive: false, signal })
  element.addEventListener('contextmenu', (event) => {
    if (press) event.preventDefault()
  }, { signal })

  return () => {
    listening.abort()
    letGo()
    settleTap()
  }
}
