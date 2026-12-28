// Paint stack — the browser's own hit test at a point on a parked root,
// wherever its host rests.
//
// The law: elementsFromPoint answers only inside the viewport and through no
// hidden back face, and a host rests either far left of the one or behind the
// other (paint/parkAway.ts). So the host opens at the viewport origin for one
// hit test, and the point moves with the root by the distance the root
// measurably moved, so the stack keeps the paint order the browser resolved:
// z-index, stacking contexts and pointer-events. A geometric walk sees only
// DOM order, and it once handed a pointer to an overlay painted beneath a
// toast (see forwardEvents.ts deepestElementAt).
//
// The host's `left` is not that distance. A fixed host under a transformed
// dock ancestor moves by its offset times the ancestor's scale: measured
// 2026-12-06 in Chrome, a host parked at -100000px under scale(0.5) moved
// its root 50,000 px, and the point moved by 100,000 px hit nothing.
//
// Ownership: deepestElementAt reads the stack and filters it to its root;
// parkAway.ts opens the host for the read and shuts it after.

import { isHostOpen, openHost } from '../paint/parkAway'
import { PARKED_HOST_ATTRIBUTE } from '../paint/parking'

export function paintStackAt(root: Element, x: number, y: number): Element[] {
  const host = root.closest<HTMLElement>(`[${PARKED_HOST_ATTRIBUTE}]`)
  if (!host || isHostOpen(host)) return root.ownerDocument.elementsFromPoint(x, y)
  const parked = root.getBoundingClientRect()
  const shut = openHost(host)
  try {
    const standing = root.getBoundingClientRect()
    return root.ownerDocument.elementsFromPoint(x + standing.left - parked.left, y + standing.top - parked.top)
  } finally {
    shut()
  }
}
