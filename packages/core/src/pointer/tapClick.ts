// Tap click — keeps a tap that landed during a scroll until the browser's own click
// says it was one.
//
// The law: a touch that lands during a scroll may only stop it, and the browser
// decides which. It says so with a trusted click after the release. The relay sends
// the touch's mouse events, focus and click from inside that click, and sends nothing
// when none comes. runningScroll.ts says which touches these are. Every other touch
// sends at its release.
//
// The fault: the relay clicked at every release over the pressed content. A tap
// that stops a flick is no tap, and Chrome gives it no click on the page, but the
// same tap in the scene pressed the button under it 31 times in 32 (Linux Chrome,
// 2026-12-22, decisions.md #139).
//
// The click is matched by its pointer first. On iOS the second click of a double
// tap carries pointerId 1 and not the touch's own, so a click no tap owns goes to
// the last one beside it (iOS 26.2 Simulator, 2026-12-22). Once another press has
// followed the tap, such a click may be that press's own, so it sends nothing. A
// swallowed tap gives no signal, so it stays here until the click of a later press.
//
// Ownership: trackPointerPlace hears the trusted events and calls this module at
// window capture, before a pointer gate can stop them. forwardEvents.ts decides
// which releases wait and what they send.

import { TAP_SLIDES_WITHIN_PX } from './pressCount'

interface Tap {
  readonly pointerId: number
  readonly root: HTMLElement
  /** Where the finger lifted, in viewport coordinates. */
  readonly place: { readonly x: number; readonly y: number } | null
  readonly send: () => void
}

interface WaitingTap extends Tap {
  /** The pointers pressed since the release. */
  readonly laterPresses: Set<number>
}

let waiting: WaitingTap[] = []
const answered = new WeakSet<Event>()

/** Keeps a tap whose finger has lifted. */
export function keepTap(tap: Tap) {
  waiting = [...waiting.filter(({ root }) => root.isConnected), { ...tap, laterPresses: new Set() }]
}

/** Notes a trusted press, whose click is its own and not an earlier tap's. */
export function noteLaterPress({ pointerId }: PointerEvent) {
  for (const tap of waiting) tap.laterPresses.add(pointerId)
}

function clickedBeside({ place, laterPresses }: WaitingTap, click: MouseEvent): boolean {
  return laterPresses.size === 0 && place !== null && Math.hypot(click.clientX - place.x, click.clientY - place.y) <= TAP_SLIDES_WITHIN_PX
}

/** Sends the tap that a trusted click belongs to. Clicks come in order, so earlier taps still waiting were swallowed. */
export function sendTap(click: MouseEvent) {
  // A key or an assistive technology clicks with a detail of 0.
  if (!click.isTrusted || click.detail === 0 || waiting.length === 0) return
  // Older Safari sends a click with no pointerId.
  const pointerId = click instanceof PointerEvent ? click.pointerId : null
  const own = waiting.filter((tap) => tap.pointerId === pointerId && !tap.laterPresses.has(tap.pointerId))
  const beside = waiting.filter((tap) => clickedBeside(tap, click))
  const tap = own.at(-1) ?? beside.at(-1)
  if (!tap) {
    waiting = waiting.filter(({ laterPresses }) => pointerId === null || !laterPresses.has(pointerId))
    return
  }
  waiting = waiting.slice(waiting.indexOf(tap) + 1)
  if (!tap.root.isConnected) return
  if (click.target instanceof Node && tap.root.contains(click.target)) answered.add(click)
  tap.send()
}

/**
 * Stops the browser's click where the relay has just sent the same one to the
 * same content. That content is under the finger when it rides over the canvas
 * or has landed since the release, and when its parked copy lies there.
 */
export function stopAnsweredClick(click: MouseEvent) {
  if (!answered.has(click)) return
  click.preventDefault()
  click.stopImmediatePropagation()
}

export function forgetTaps() {
  waiting = []
}
