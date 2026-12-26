// Texel mapping — whether a store holds one texel for each device pixel its box
// covers, so the pixel-grid snap may draw the two one to one.
//
// A source cuts its store to the box's nearest whole texel. The box is the
// measured one, or a `size` the developer rounded to a whole CSS px, so an exact
// store differs from the footprint by at most (density + 1) / 2 device px,
// density being device px per CSS px. With one device px allowed at any density,
// a store of 642 rows over a footprint of 640.95 was redrawn off the grid:
// 34,259 pixels of the form differed from the page (gate:handoff-fidelity at
// device scale 3, m2, Chrome 159, 2026-12-25).

/** Whether `texels` land one to one on a `footprint` of device px drawn from a box of `cssSize` CSS px. */
export function texelsMapToPixels(texels: number, footprint: number, cssSize: number): boolean {
  const density = footprint / Math.max(1, cssSize)
  return Math.abs(texels - footprint) <= (density + 1) / 2
}
