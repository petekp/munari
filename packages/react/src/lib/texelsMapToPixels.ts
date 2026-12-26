// Texel mapping — whether a store holds one texel for each device pixel its box
// covers, so the pixel-grid snap may draw the two one to one.
//
// A source cuts its store to the box's nearest whole texel, half a device px
// off at most, and a canvas a hair taller than its rows moves the footprint a
// little more. One device px allows for both. A store a whole px off was cut
// for another box or density, and pinning it would resize the Surface.

/** Whether `texels` land one to one on a `footprint` of device px. */
export function texelsMapToPixels(texels: number, footprint: number): boolean {
  return Math.abs(texels - footprint) < 1
}
