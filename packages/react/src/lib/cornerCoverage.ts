// Corner coverage — whether a capture's alpha at the rounded corners says how
// much of each pixel the card covers.
//
// The law: a corner mask may take the capture's alpha only where that alpha is
// the card's alone (decisions.md #118). Outer ink, a shadow or an outline,
// reaches into the box's corners outside the curve, so its alpha there counts
// as card. A finish then lit the shadow as part of its body, 50 levels from
// the page, and a card that draws no pad kept a dark patch up to 76 levels
// deep in each corner (m5, Chrome 159, device scale 2, 2026-12-31).
//
// Ownership: both renderers ask here before they let a mask read the
// capture's alpha. A draw of the whole raster, ink included, does not ask.

import type { SurfaceChrome } from '@munari/core'

/** Is the capture's alpha at the rounded corners the card's own coverage, with no outer ink in it? */
export function alphaCoversCard(chrome: SurfaceChrome | null | undefined): boolean {
  return chrome?.cornersCarried === true && chrome.outset <= 0
}
