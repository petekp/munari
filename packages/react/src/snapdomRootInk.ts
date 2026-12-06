// Root ink — the capture root's outline and box-shadow, put back on a snapDOM
// clone.
//
// The law: a snapDOM capture of a Surface root keeps every part of the root's
// outline and box-shadow that paints inside its border box, as html-in-canvas
// does. The raster is the border box, so whatever paints outside it is
// clipped either way.
//
// The fault: snapdom.ts captures with `outerShadows: false`, which strips both
// from the root, including an inset outline, which decisions.md #90 asks a
// root to use, and an inset shadow. Measured 2026-12-06 through
// createDomTextureSource, Chrome 159: a 1px inset outline on the root differed
// from html-in-canvas on all 636 pixels of its ring (Δ246) and a 3px inset
// shadow on 1,884 (Δ243). Restored, these and an outset outline and an outer
// shadow differ on none.
//
// Ownership: snapdom.ts orders the plugins, and runs this one before the frame
// split yields, in the task that built the clone, so a transition or a hover
// cannot land between the clone and the style it reads. This module only
// copies the root's computed style onto the clone.

import type { SnapdomPlugin } from '@zumer/snapdom'

export const rootInkPlugin: SnapdomPlugin = {
  name: 'munari-root-ink',
  pure: true,
  afterClone(context) {
    const { clone, element } = context
    if (!(clone instanceof HTMLElement) || !(element instanceof Element)) return
    const style = getComputedStyle(element)
    clone.style.boxShadow = style.boxShadow
    if (style.outlineStyle === 'none') return
    clone.style.outline = `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor}`
    clone.style.outlineOffset = style.outlineOffset
  },
}
