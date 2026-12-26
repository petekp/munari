// Card outline — the nearest point of a rounded card's outline to a point on
// or around the card, as TSL nodes. A finish shades its rounded edge from it,
// and a Surface's edge light follows it.
//
// The law: one function states where the outline is and which way it faces,
// so an edge and the light on it turn a corner together. Its twin for the
// compiled finishes is `surfaceCardOutline` (packages/cli/src/finishReliefAuthor.ts).
//
// Ownership: finishNodes.ts and SurfaceEdgeLightMeshes.tsx each load on
// demand and share this module, which imports only three.

import type { Node } from 'three/webgpu'
import { abs, float, length, max, min, select, sign, vec2 } from 'three/tsl'

export interface CardOutline {
  /** CSS px, negative inside. */
  readonly distance: Node<'float'>
  /** The unit direction out of the card there, y down. */
  readonly outward: Node<'vec2'>
}

/**
 * The outline of a rounded-rect card of half size `half` and corner radii
 * `radii` (tl, tr, br, bl), with no corner sharper than `leastRadius`. `p`
 * is CSS px from the card's center, y down.
 */
export function cardOutline(
  p: Node<'vec2'>,
  half: Node<'vec2'>,
  radii: Node<'vec4'>,
  leastRadius: Node<'float'>,
): CardOutline {
  const left = p.x.lessThan(0)
  const top = p.y.lessThan(0)
  const r = max(select(left, select(top, radii.x, radii.w), select(top, radii.y, radii.z)), leastRadius)
  const q = abs(p).sub(half).add(r)
  const outside = max(q, vec2(0, 0))
  const outsideLength = length(outside)
  const distance = outsideLength.add(min(max(q.x, q.y), float(0))).sub(r)
  const inCorner = q.x.greaterThan(0).and(q.y.greaterThan(0))
  const awayFromCenter = select(inCorner, outside.div(max(outsideLength, float(1e-4))), select(q.x.greaterThan(q.y), vec2(1, 0), vec2(0, 1)))
  return { distance, outward: awayFromCenter.mul(sign(p)) }
}
