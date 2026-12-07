// Paint stack — the browser's own hit test at a point on a parked root,
// wherever its host rests.
//
// The law: elementsFromPoint answers only inside the viewport, and a
// snapDOM host rests far left of it (paint/parkAway.ts). Such a host stands
// at the viewport origin for one hit test, and the point moves with the
// root by the distance the root measurably moved, so the stack keeps the
// paint order the browser resolved: z-index, stacking contexts and
// pointer-events. A geometric walk sees only DOM order, and it once handed a
// pointer to an overlay painted beneath a toast (see forwardEvents.ts
// deepestElementAt).
//
// The host's `left` is not that distance. A fixed host under a transformed
// dock ancestor moves by its offset times the ancestor's scale: measured
// 2026-12-06 in Chrome, a host parked at -100000px under scale(0.5) moved
// its root 50,000 px, and the point moved by 100,000 px hit nothing.
//
// Ownership: deepestElementAt reads the stack and filters it to its root;
// this module only reads and restores the host's `left`.

import { PARKED_HOST_ATTRIBUTE } from '../paint/domTextureSource'

export function paintStackAt(root: Element, x: number, y: number): Element[] {
  const host = root.closest<HTMLElement>(`[${PARKED_HOST_ATTRIBUTE}]`)
  const parkedLeft = host?.style.left ?? ''
  if (!host || !Number.parseFloat(parkedLeft)) return root.ownerDocument.elementsFromPoint(x, y)
  const parked = root.getBoundingClientRect()
  host.style.left = '0px'
  try {
    const standing = root.getBoundingClientRect()
    return root.ownerDocument.elementsFromPoint(x + standing.left - parked.left, y + standing.top - parked.top)
  } finally {
    host.style.left = parkedLeft
  }
}
