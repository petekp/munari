// Raster draw — a finished raster put into the capture store.
//
// The law: the raster lands where a fresh paint of the store as cut now
// lies (`replayPlacement`, platform.md #55), its box's corner on that
// paint's corner, at that paint's pitch, with the store's strips past it
// filled from its edge (`placeRaster`, #15). The returned placement tells
// every sampler where its box lies. A store that cannot be drawn into fails
// the capture rather than completing it.
//
// The fault: the raster was drawn at one pitch and its receipt named
// another. Asked for 2 texels per CSS px, a 111.75 px box at device scale 2
// was reported at store ÷ box, 224 / 111.75 = 2.0045, so samplers put its
// far edge half a texel past the pixels (decisions.md #44).
//
// Ownership: `rasterizedSource` decides whether a finished raster is
// published; this module only draws the one it publishes.

import { captureContext, type CaptureCanvas } from './domTextureSource'
import { placeRaster, type PaintPlacement, type RasterPlacement } from './rasterCarry'
import type { RasterImage } from './rasterizer'

/**
 * Put a finished raster whose box lies at `made` into the store as cut now,
 * and return where its paint lies.
 *
 * It is usually the same store, and then the raster was asked for at the
 * fresh pitch and lands 1:1. A box that moves every frame is the normal case
 * during a lift, and a raster that always arrives one frame late must still
 * cover the store, or the texture would flicker between a full frame and a
 * partial one; the strips cover what the raster does not reach.
 *
 * Throws when the store cannot be drawn into, so the capture fails instead
 * of publishing a receipt for pixels that never arrived. With a null
 * context this once returned quietly and the caller reported a completed
 * paint (reproduced 2026-09-27 by fault injection, decisions.md #60).
 */
export function drawRaster(
  body: Pick<CaptureCanvas, 'canvas' | 'freshPlacement'>,
  image: RasterImage,
  made: RasterPlacement,
): PaintPlacement {
  const { canvas } = body
  const ctx = captureContext(canvas)
  if (!ctx || !('drawImage' in ctx)) {
    throw new Error('munari: the capture canvas has no 2D context, so the raster was not drawn')
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const target = body.freshPlacement()
  placeRaster(ctx, [canvas.width, canvas.height], image, made, target)
  return target
}
