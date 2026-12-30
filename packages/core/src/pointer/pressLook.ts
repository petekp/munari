// Press look — how long an element looks pressed for one press.
//
// The law: a mouse press shows from its down to its release. A finger's shows once
// the finger has rested, and ends when it slides, lifts or is cancelled, so a scroll
// that starts on a button never shows one. A tap too short to have shown yet shows
// at its release, for as long as Chrome shows one on the page and until a picture of
// the content has it.
//
// The faults (Chrome 159, 2026-12-29): the twin came at contact. HTML-in-canvas
// flashed the button under every scroll, where the page shows nothing. snapDOM waited
// for the finger to rest before it took a picture, and a tap of 40 to 80 ms had
// ended by then, so no picture showed it. A finger that slid 100 px off a button
// kept its look until it lifted.
//
// Ownership: the pointer routes say when a press starts and ends, pressCount.ts
// whether its finger slid, and settledLook.ts whether a picture is behind.

import { HOVER_SETTLE_MS } from '../paint/capturePacing'
import { latestTouchSlid } from './pressCount'
import { ACTIVE_ATTR, chainTwin } from './twins'

// Chrome keeps `:active` for 146 to 167 ms after a tap (Chrome 159, 2026-12-29).
const TAP_SHOWS_MS = 150
// A source that takes no picture, such as one out of view, must not hold the look on.
const TAP_WAITS_WITHIN_MS = 1000

export interface PressLook {
  /** A press on `target` began. */
  begin(target: Element, isFinger: boolean): void
  /** The press let go. A finger that did not slide made a tap, which still shows. */
  release(): void
  /** Shows a tap on `target`, whose press was not heard. */
  tap(target: Element): void
  /** Ends the look at once. */
  end(): void
}

interface OpenPress {
  readonly target: Element
  readonly isFinger: boolean
  readonly over: AbortController
  shownAt: number | null
}

const behind = new WeakMap<Element, () => boolean>()

/** Lets a tap on content in `element` show until `isBehind` says the last picture has it. */
export function showTapsUntilPictured(element: Element, isBehind: () => boolean, signal: AbortSignal) {
  behind.set(element, isBehind)
  signal.addEventListener('abort', () => behind.delete(element), { once: true })
}

function isPictureBehind(target: Element): boolean {
  for (let element: Element | null = target; element; element = element.parentElement) {
    if (behind.get(element)?.()) return true
  }
  return false
}

export function createPressLook(root: Element): PressLook {
  const mark = chainTwin(root, ACTIVE_ATTR)
  let press: OpenPress | null = null

  const show = (own: OpenPress) => {
    own.shownAt ??= performance.now()
    // Content that left the card since the contact is the page's again.
    if (root.contains(own.target)) mark(own.target)
    return own.shownAt
  }
  const end = () => {
    press?.over.abort()
    press = null
    mark(null)
  }
  const begin = (target: Element, isFinger: boolean): OpenPress => {
    end()
    const over = new AbortController()
    const own: OpenPress = { target, isFinger, over, shownAt: null }
    press = own
    if (!isFinger) {
      show(own)
      return own
    }
    const rest = setTimeout(() => show(own), HOVER_SETTLE_MS)
    over.signal.addEventListener('abort', () => clearTimeout(rest))
    window.addEventListener('pointermove', () => {
      if (latestTouchSlid()) end()
    }, { capture: true, signal: over.signal })
    return own
  }
  const tap = (target: Element) => {
    const own = press?.target === target ? press : begin(target, true)
    const shownAt = show(own)
    const endOnceSeen = () => {
      if (press !== own) return
      const shownFor = performance.now() - shownAt
      const isDue = shownFor < TAP_SHOWS_MS || target.matches(':active') || isPictureBehind(target)
      if (isDue && shownFor < TAP_WAITS_WITHIN_MS) requestAnimationFrame(endOnceSeen)
      else end()
    }
    endOnceSeen()
  }

  return {
    begin,
    release() {
      if (press?.isFinger && !latestTouchSlid()) tap(press.target)
      else end()
    },
    tap,
    end,
  }
}
