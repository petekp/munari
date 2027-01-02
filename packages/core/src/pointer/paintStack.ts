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
import { HELD_HIT_ATTRIBUTE, PARKED_HOST_ATTRIBUTE } from '../paint/parking'
import { geometricHit } from './geometricHit'
import { surfaceCursorAt } from './hoverMirror'

export interface DeepestHit {
  readonly target: Element | null
  readonly cursor: string
}

function firstInRoot(stack: Element[], root: Element): Element | null {
  for (const el of stack) if (root.contains(el)) return el
  return null
}

function hitInDocument(root: Element, x: number, y: number): DeepestHit {
  if ('elementsFromPoint' in root.ownerDocument) {
    const host = root.closest<HTMLElement>(`[${PARKED_HOST_ATTRIBUTE}]`)
    if (host && !isHostOpen(host)) {
      const parked = root.getBoundingClientRect()
      const shut = openHost(host)
      let hasStack = false
      let target: Element | null = null
      let cursor = ''
      try {
        const standing = root.getBoundingClientRect()
        const stack = root.ownerDocument.elementsFromPoint(x + standing.left - parked.left, y + standing.top - parked.top)
        hasStack = stack.length > 0
        if (hasStack) {
          target = firstInRoot(stack, root)
          cursor = target ? surfaceCursorAt(target) : ''
        }
      } finally {
        shut()
      }
      if (hasStack) return { target, cursor }
    } else {
      const stack = root.ownerDocument.elementsFromPoint(x, y)
      if (stack.length > 0) {
        const target = firstInRoot(stack, root)
        return { target, cursor: target ? surfaceCursorAt(target) : '' }
      }
    }
  }
  const fallback = geometricHit(root, x, y)
  return { target: fallback, cursor: fallback ? surfaceCursorAt(fallback) : '' }
}

/**
 * Find the deepest element in `root` at (x, y) and read its cursor while a
 * parked host is open for `elementsFromPoint`, shutting the host before return.
 */
export function deepestHitWithCursor(root: Element, x: number, y: number): DeepestHit {
  if (root instanceof HTMLElement && root.hasAttribute(HELD_HIT_ATTRIBUTE)) {
    const savedStyle = root.getAttribute('style')
    root.style.pointerEvents = 'auto'
    try {
      return hitInDocument(root, x, y)
    } finally {
      if (savedStyle === null) root.removeAttribute('style')
      else root.setAttribute('style', savedStyle)
    }
  }
  return hitInDocument(root, x, y)
}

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
