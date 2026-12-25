// Press defaults — what the browser does by itself for a trusted press, which a
// relayed one has to do in its place.
//
// The law: focus moves where and when it would on the page. It moves at
// mousedown, a prevented pointerdown or mousedown leaves it, and a label's
// control takes it at the label's click. Before this, the relay focused at the
// release, ignored preventDefault and skipped labels, so a toolbar button took
// the focus of the field it served (2026-12-21, Chrome 159, decisions.md #139).
//
// Ownership: forwardEvents.ts dispatches the press and decides when these run.

import { startsPress } from './lostPress'

const FOCUSABLE =
  'input:not(:disabled), textarea:not(:disabled), select:not(:disabled), button:not(:disabled), a[href], summary, [tabindex]:not(:disabled), [contenteditable]:not([contenteditable="false"])'

export const focusableFrom = (target: Element) => target.closest<HTMLElement>(FOCUSABLE)

function blurActive() {
  const active = document.activeElement
  if (active instanceof HTMLElement) active.blur()
}

/** The default action of `mousedown`: focus the nearest focusable element, or none. */
export function focusPressed(target: Element) {
  // The cancelled canvas `mousedown` would also have given an iframe the
  // keyboard; without this, keys keep going to the parent page.
  if (!document.hasFocus()) window.focus()
  const focusable = focusableFrom(target)
  if (focusable) focusable.focus({ preventScroll: true })
  else blurActive()
}

let releaseHeld: (() => void) | null = null

/**
 * The canvas still gets the trusted `mousedown` of the gesture, after the
 * `pointerdown` the relay runs on, and its default would move focus off the
 * content. A touch sends it after the release, and a second mouse button sends
 * another one, so the hold lasts until the next primary pointer goes down.
 */
export function holdFocusAgainstRealMousedown() {
  releaseHeld?.()
  const listening = new AbortController()
  releaseHeld = () => listening.abort()
  const options = { capture: true, signal: listening.signal }
  window.addEventListener('mousedown', (event) => {
    if (event.isTrusted) event.preventDefault()
  }, options)
  const endAtPress = (event: PointerEvent) => {
    if (event.isTrusted && event.isPrimary && startsPress(event)) listening.abort()
  }
  window.addEventListener('pointerdown', endAtPress, options)
  window.addEventListener('pointermove', endAtPress, options)
}

/**
 * Dispatch a relayed click, and focus the control of a label it activates. The
 * browser decides whether the label activates, and the focus lands before the
 * control's own click handlers, as on the page.
 */
export function clickFocusingLabel(target: Element, send: () => void) {
  const label = target.closest('label')
  if (!label || label.control === target) {
    send()
    return
  }
  const focusControl = (event: Event) => {
    const control = label.control
    if (control && event.target === control) control.focus({ preventScroll: true })
  }
  window.addEventListener('click', focusControl, true)
  try {
    send()
  } finally {
    window.removeEventListener('click', focusControl, true)
  }
}
