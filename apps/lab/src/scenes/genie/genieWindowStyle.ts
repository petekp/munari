// Genie window style — a window's place on the desk as the inline style its
// stylesheet reads, and its rung in the paint order as a z-index.
//
// Ownership: Genie.tsx owns the offsets and the order; genieDesk.css and
// geniePhone.css turn them into a place.

import type { CSSProperties } from 'react'

/**
 * A window's inline style. React's own CSSProperties has no room for a
 * custom property, so the ones the stylesheet reads are named here.
 */
interface WindowVars extends CSSProperties {
  '--dx': string
  '--dy': string
  '--grid': string
}

/**
 * Stack order, the drag's COMMITTED offset, and the step both round to.
 *
 * During a drag the two offsets are written straight to the element and this
 * object holds the value from before it — which is safe only because React
 * diffs style property by property against its own last render, never
 * against the DOM, so an unchanged `--dx` here is not re-asserted over the
 * hand's.
 */
export function windowStyle(zIndex: number, at: { x: number; y: number } | undefined, grid: string): WindowVars {
  return {
    zIndex,
    '--dx': `${at?.x ?? 0}px`,
    '--dy': `${at?.y ?? 0}px`,
    '--grid': grid,
  }
}

/** A window's z-index from its rung in the paint order. Windows take the even
 *  numbers so the overlay can take the odd one just above any rung. */
export const windowZ = (rung: number) => 2 * (rung + 1)
