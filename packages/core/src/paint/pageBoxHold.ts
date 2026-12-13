// Page box hold — what a binding writes on the one element a Surface adds to
// the page while the scene shows its content: the element's own paint is
// hidden, and with the layout its box (display: contents), while the
// capture host parked inside it goes on showing the scene's content.
//
// The law: a box hold writes visibility, and display when the layout
// reflows, !important, and nothing else. Parked content sets its own
// visibility (parking.ts), so the hidden box does not hide it. It writes
// neither opacity, inert nor aria-hidden, which no descendant can undo: the
// host in the dock shows the scene's content and takes its input.
// The page slot beside the dock takes the full hold (pageHold.ts). A box
// hold shares the page hold's records, so withPageHoldsLifted lifts it and
// isPageHoldWrite names its writes.
//
// The fault: with the dock beside the slot instead of inside the Surface's
// element, `:nth-child` counted the dock, and striped rows after a Surface
// took the wrong stripe at every handoff: 10,964 px at DPR 1 and 42,670 px at
// DPR 2 (gate:handoff-fidelity fixture/gpu/rows, M2, 2026-12-12). Holding
// the element as content would make the dock's host inert (decisions.md #128).
//
// Ownership: the /gpu hold (surfaceDomHold.ts) and the root binding's
// PageBinding hold each Surface element here; pageHold.ts owns the records.

import {
  asHoldWrite, BOTH_KINDS, HELD_PAGE_ATTRIBUTE, HELD_PRIORITY, heldDisplay, hidesLayout, holds, inlineOf, remember,
  restoreInline, settleTransitions, writeHeldLayout, type HeldElement, type PageHoldOwner,
} from './pageHold'

function addBoxOwner(element: HTMLElement, owner: PageHoldOwner, hideLayout: boolean): void {
  const known = holds.get(element)
  if (!known?.box) throw new Error(BOTH_KINDS)
  const hidden = hidesLayout(known)
  known.owners.set(owner, hideLayout)
  if (!writeHeldLayout(element, known, hidden)) return
  element.setAttribute(HELD_PAGE_ATTRIBUTE, hidesLayout(known) ? 'layout' : 'paint')
  remember(element)
  settleTransitions(element)
}

function holdBox(element: HTMLElement, owner: PageHoldOwner, hideLayout: boolean): void {
  const state: HeldElement = {
    visibility: inlineOf(element, 'visibility'),
    display: inlineOf(element, 'display'),
    opacity: inlineOf(element, 'opacity'),
    inert: element.inert,
    ariaHidden: element.getAttribute('aria-hidden'),
    focus: null,
    owners: new Map([[owner, hideLayout]]),
    pageWrites: new MutationObserver(() => {}),
    pageWrote: new Set(),
    box: true,
  }
  holds.set(element, state)
  element.style.setProperty('visibility', 'hidden', HELD_PRIORITY)
  if (hideLayout) element.style.setProperty('display', heldDisplay(state), HELD_PRIORITY)
  element.setAttribute(HELD_PAGE_ATTRIBUTE, hideLayout ? 'layout' : 'paint')
  remember(element)
  settleTransitions(element)
}

function releaseBox(element: HTMLElement, owner: PageHoldOwner): void {
  const state = holds.get(element)
  if (!state?.owners.has(owner)) return
  if (!state.box) throw new Error(BOTH_KINDS)
  const hidden = hidesLayout(state)
  state.owners.delete(owner)
  if (state.owners.size) {
    if (!writeHeldLayout(element, state, hidden)) return
    element.setAttribute(HELD_PAGE_ATTRIBUTE, hidesLayout(state) ? 'layout' : 'paint')
  } else {
    holds.delete(element)
    restoreInline(element, 'visibility', state.visibility, 'hidden')
    restoreInline(element, 'display', state.display, heldDisplay(state))
    element.removeAttribute(HELD_PAGE_ATTRIBUTE)
  }
  remember(element)
  settleTransitions(element)
}

/**
 * Hold or release the box of `element` for `owner`: its own paint, and with
 * `hideLayout` its box (display: contents). Writes neither opacity, inert
 * nor aria-hidden, so hold the page content inside it with setPageHeld.
 */
export function setPageBoxHeld(element: HTMLElement, owner: PageHoldOwner, held: boolean, hideLayout = false): void {
  asHoldWrite(() => {
    if (!held) releaseBox(element, owner)
    else if (holds.has(element)) addBoxOwner(element, owner, hideLayout)
    else holdBox(element, owner, hideLayout)
  })
}
