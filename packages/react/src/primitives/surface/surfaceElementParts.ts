// Surface element parts — what both bindings' Surface element shares: the
// attribute that marks it, the dock style, and the lookup from a page slot
// to the element around it (decisions.md #128).

import type { CSSProperties } from 'react'

/** Marks the one element a Surface adds to its parent, on both bindings. */
export const SURFACE_ELEMENT_ATTRIBUTE = 'data-munari-surface-element'

/** The dock after the page slot parks the capture host: no box of its own, and no hits on itself. */
export const SURFACE_DOCK_STYLE: CSSProperties = { display: 'contents', pointerEvents: 'none' }

/** The Surface element around `slot`, when the slot has one. */
export function surfaceElementOf(slot: HTMLElement): HTMLElement | null {
  const element = slot.parentElement
  return element?.hasAttribute(SURFACE_ELEMENT_ATTRIBUTE) ? element : null
}
