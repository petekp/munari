// Raster carry — the copy of a capture's raster into its re-cut store.
//
// The law: writing `canvas.width` clears the store, and the engine's refill
// lands after the frame that asked (platform.md #12). So a re-cut copies the
// old raster into the new store first: a frame of an older layout, never
// blank. The copy moves the paint from where it lies to where a fresh paint
// of the new store would lie, at that paint's pitch, so a sampler maps the
// box onto it as it does a fresh one (decisions.md #15). Rows and columns
// the old raster does not reach repeat its last ones, as a clamped sampler
// would.
//
// The faults: stretched over the new box, the carried paint of a form grown
// from 111 to 111.5 px showed its focus ring at 1,016 of the page's 1,304
// dark pixels on the first frame after the resize, on both bindings (Apple
// M2, Chrome 159, 2026-12-07). Carried at its own pitch, the Knobs face
// painted in a 1000 × 1006 store the band held forward sampled 80 rows past
// the bottom of the exact 1120 × 926 store. Its POWER and MIRROR labels
// vanished and its LEDs smeared: 4,570 pixels of the bottom band differed
// from the fresh paint, against 78 between two fresh paints (Apple M2,
// Chrome 159, device scale 2, 2026-12-19).
//
// Ownership: the capture canvas (domTextureSource.ts) decides when to re-cut
// and holds the placement, and `drawRaster` places a finished snapDOM raster
// through the same law; this module draws the pixels.

import { captureContext } from './captureMemory'

/**
 * The store texel of the paint's top-left corner, and the paint's store
 * texels per CSS px on each axis. A fresh paint fills the box at the inset
 * (`filling`).
 */
export interface PaintPlacement {
  readonly origin: readonly [number, number]
  readonly pitch: readonly [number, number]
}

/**
 * A fresh paint of `painted` CSS px filling `box` (store texels) at `inset`.
 * Neither measured replay law fits every box yet (platform.md #55), and this
 * one matched the page exactly for a 111.5 px box at device scale 1.
 */
export function filling(
  inset: readonly [number, number],
  box: { readonly width: number; readonly height: number },
  painted: readonly [number, number],
): PaintPlacement {
  return { origin: inset, pitch: [box.width / Math.max(1, painted[0]), box.height / Math.max(1, painted[1])] }
}

/**
 * Re-cut `canvas` to `width` × `height` and carry its raster from
 * `placement` to `target` (`placeRaster`). Returns false, leaving the store
 * uncut, when the canvas has no 2D context to carry with.
 */
export function carryRaster(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  placement: PaintPlacement,
  target: PaintPlacement,
): boolean {
  const ctx = captureContext(canvas)
  if (!ctx || !('drawImage' in ctx)) return false
  const keep = document.createElement('canvas')
  keep.width = canvas.width
  keep.height = canvas.height
  const kctx = captureContext(keep)
  if (!kctx || !('drawImage' in kctx)) return false
  kctx.drawImage(canvas, 0, 0)
  canvas.width = width
  canvas.height = height
  placeRaster(ctx, [width, height], keep, placement, target)
  return true
}

/**
 * Draw `source`, whose paint lies at `placement`, into a cleared store of
 * width × height texels so the paint lies at `target`, and fill the store's
 * strips right of and below it with its last column and row.
 */
export function placeRaster(
  ctx: CanvasRenderingContext2D,
  [width, height]: readonly [number, number],
  source: CanvasImageSource & { readonly width: number; readonly height: number },
  placement: PaintPlacement,
  target: PaintPlacement,
): void {
  const sx = target.pitch[0] / placement.pitch[0], sy = target.pitch[1] / placement.pitch[1]
  const x0 = target.origin[0] - placement.origin[0] * sx, y0 = target.origin[1] - placement.origin[1] * sy
  const kw = source.width * sx, kh = source.height * sy
  const right = x0 + kw, bottom = y0 + kh
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.drawImage(source, x0, y0, kw, kh)
  // One source texel spread over a strip: filtering it would blend in
  // whatever lies outside the source rectangle.
  ctx.imageSmoothingEnabled = false
  if (right < width) ctx.drawImage(source, source.width - 1, 0, 1, source.height, right, y0, width - right, kh)
  if (bottom < height) ctx.drawImage(source, 0, source.height - 1, source.width, 1, x0, bottom, kw, height - bottom)
  if (right < width && bottom < height) {
    ctx.drawImage(source, source.width - 1, source.height - 1, 1, 1, right, bottom, width - right, height - bottom)
  }
  ctx.imageSmoothingEnabled = true
}
