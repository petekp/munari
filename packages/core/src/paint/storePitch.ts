// Store pitch — the backing pixels per CSS px at which a rasterizer draws a
// box into its texture store.
//
// The law: a raster lands at the density the store was cut at, the way the
// native html-in-canvas replay does, never at store ÷ box. The fault, measured
// 2026-12-04 in headless Chrome 159 at device scale 2: a snapDOM capture of a
// 111.75 px form drew at 224 / 111.75 = 2.0045, stretched its content into
// the store's extra half row, and differed from the page in 6,505 pixels; at
// this pitch it differed in none (decisions.md #44).
//
// `rasterizedSource` owns when a capture runs; this module owns only the
// number it hands the rasterizer.

/**
 * Backing pixels per CSS px for a raster of `box` CSS px into a store of
 * `store` texels cut at `density`.
 *
 * A box whose edge falls between device pixels is painted on whole ones, and
 * the native replay lands at the density itself: a 111.75 px box at density
 * 2 fills 224 rows at exactly 2. Dividing the store by the box instead
 * (224 / 111.75 = 2.0045) stretches the content to fill the extra half row,
 * so its lower half drifts toward a device row against the page. Measured
 * 2026-12-04 in headless Chrome 159 at device scale 2: a snapDOM capture of
 * a 111.75 px form differed from its page pixels in 6,505 pixels at the
 * store-over-box pitch and in none at this one. A store the band holds
 * forward has a different row count, and the pitch follows it.
 */
export function storePitch(store: number, box: number, density: number): number {
  const rows = Math.max(1, Math.round(box * density))
  return (store / rows) * density
}

