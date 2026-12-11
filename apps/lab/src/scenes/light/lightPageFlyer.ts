// Page flyer — the corners of the card resting on the page, as the Light
// scene's relief and shadows read them.
//
// The law: a hidden card casts nothing, and a shown one stands off the page
// by POSTCARD_STANDOFF.
//
// Ownership: LightLamp measures the card each relief pass through this.

import { POSTCARD_STANDOFF } from './lightLaw'

const pageFlyerCorners = new Float32Array(12)

// The card resting on the page, measured now: its box with the raised
// standoff, or nothing while it is hidden.
export function pageFlyer(element: HTMLElement): Float32Array | null {
  if (element.closest('[hidden], [aria-hidden="true"]')) return null
  const r = element.getBoundingClientRect()
  if (r.width === 0 || r.height === 0) return null
  const xs = [r.left, r.right, r.right, r.left]
  const ys = [r.top, r.top, r.bottom, r.bottom]
  for (let index = 0; index < 4; index++) {
    pageFlyerCorners[index * 3] = xs[index]
    pageFlyerCorners[index * 3 + 1] = ys[index]
    pageFlyerCorners[index * 3 + 2] = POSTCARD_STANDOFF
  }
  return pageFlyerCorners
}
