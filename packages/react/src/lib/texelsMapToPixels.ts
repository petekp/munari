// Texel mapping — whether a store holds one texel for each device pixel its box
// covers, so the pixel-grid snap may draw the two one to one.
//
// A source cuts its store by rounding the box to a whole CSS px and then the
// store to a whole texel, so an exact store differs from the footprint by at
// most (density + 1) / 2 device px, density being device px per CSS px. Root
// allowed one device px at any density. At 3 a form 213.667 px tall stores 642
// rows and covers 641, and a canvas 0.05 device px taller than its rows took
// that past one: 34,259 pixels of the form differed from the page
// (gate:handoff-fidelity at device scale 3, m2, Chrome 159, 2026-12-25).

/** Whether `texels` land one to one on a `footprint` of device px drawn from a box of `cssSize` CSS px. */
export function texelsMapToPixels(texels: number, footprint: number, cssSize: number): boolean {
  const density = footprint / Math.max(1, cssSize)
  return Math.abs(texels - footprint) <= (density + 1) / 2
}
