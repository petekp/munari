// Surface element parts — what both bindings' Surface element shares: the
// attribute that marks it, the dock style, the lookup from a page slot to the
// element around it (decisions.md #128), and the marker on the root that
// holds a Surface's source DOM.
//
// The law: every Surface source root carries the same marker, on both
// bindings and every capture engine. The fault: the /gpu binding left its
// root unmarked, so on snapDOM, where the parked host is a plain container
// docked far off-screen, Tear planner's sheet read as content on the page
// and gate:demo-controls mapped it by hand (19 Dec 2026). The parked host
// around the root is core's (`PARKED_HOST_ATTRIBUTE`), and it marks the host,
// not the root.

import type { CSSProperties } from 'react'

/** Marks the one element a Surface adds to its parent, on both bindings. */
export const SURFACE_ELEMENT_ATTRIBUTE = 'data-munari-surface-element'

/** The dock after the page slot parks the capture host: no box of its own, and no hits on itself. */
export const SURFACE_DOCK_STYLE: CSSProperties = { display: 'contents', pointerEvents: 'none' }

/** Marks the root that holds a Surface's source DOM, for probes and the authoring contract. */
export const SOURCE_HOST_ATTRIBUTE = 'data-munari-source-host'
/** Marks which copy of the source tree an instance root is. */
const INSTANCE_ATTRIBUTE = 'data-munari-instance'

/** Mark `root` as the root that holds a Surface's source DOM. */
export function markSourceRoot<T extends HTMLElement>(root: T): T {
  root.setAttribute(SOURCE_HOST_ATTRIBUTE, '')
  root.setAttribute(INSTANCE_ATTRIBUTE, 'source')
  return root
}

/** The Surface element around `slot`, when the slot has one. */
export function surfaceElementOf(slot: HTMLElement): HTMLElement | null {
  const element = slot.parentElement
  return element?.hasAttribute(SURFACE_ELEMENT_ATTRIBUTE) ? element : null
}
