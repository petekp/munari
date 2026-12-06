// Paint stack — the browser's own hit test at a point on a parked root,
// wherever its host rests.
//
// The law: elementsFromPoint answers only inside the viewport, and a
// snapDOM host rests far left of it (paint/parkAway.ts). Such a host stands
// at the viewport origin for one hit test, and the point moves with it, so
// the stack keeps the paint order the browser resolved: z-index, stacking
// contexts and pointer-events. A geometric walk sees only DOM order, and it
// once handed a pointer to an overlay painted beneath a toast (see
// forwardEvents.ts deepestElementAt).
//
// Ownership: deepestElementAt reads the stack and filters it to its root;
// this module only reads and restores the host's `left`.

import { PARKED_HOST_ATTRIBUTE } from '../paint/domTextureSource'

export function paintStackAt(root: Element, x: number, y: number): Element[] {
  const host = root.closest<HTMLElement>(`[${PARKED_HOST_ATTRIBUTE}]`)
  const away = host ? Number.parseFloat(host.style.left) : 0
  if (!host || !away) return root.ownerDocument.elementsFromPoint(x, y)
  host.style.left = '0px'
  const stack = root.ownerDocument.elementsFromPoint(x - away, y)
  host.style.left = `${away}px`
  return stack
}
