// Raster draw — a finished raster put into the capture store.
//
// The law: the raster lands where a fresh paint of the store as cut now
// lies, its box's corner on the store's box corner, at that paint's pitch,
// with the store's strips past it filled from its edge (`placeRaster`, #15).
// The returned placement tells every sampler where its box lies. A store that
// cannot be drawn into fails the capture rather than completing it.
//
// Ownership: `rasterizedSource` decides whether a finished raster is
// published; this module only draws the one it publishes.

import { captureContext, type CaptureCanvas } from './domTextureSource'
import { filling, placeRaster, type PaintPlacement } from './rasterCarry'
import type { RasterImage } from './rasterizer'

/** A capture store's size and its box's share of it, in texels. */
export interface StoreCut {
  readonly store: readonly [number, number]
  readonly box: readonly [number, number]
}

const insetOf = ({ store, box }: StoreCut) => [(store[0] - box[0]) / 2, (store[1] - box[1]) / 2] as const

/**
 * Put a finished raster of the `painted` CSS box, made for the store `asked`,
 * into the store as cut now, and return where its paint lies.
 *
 * It is usually the same store, and then this is a 1:1 blit at the origin —
 * the native engine's replay law (platform.md #8), and the reason an element
 * smaller than its host lands small instead of being stretched across it.
 * A box that moves every frame is the normal case during a lift, and a raster
 * that always arrives one frame late must still cover the store, or the
 * texture would flicker between a full frame and a partial one; the strips
 * cover what the raster does not reach.
 *
 * Throws when the store cannot be drawn into, so the capture fails instead
 * of publishing a receipt for pixels that never arrived. With a null
 * context this once returned quietly and the caller reported a completed
 * paint (reproduced 2026-09-27 by fault injection, decisions.md #60).
 */
export function drawRaster(
  body: Pick<CaptureCanvas, 'canvas' | 'boxStore' | 'size'>,
  image: RasterImage,
  painted: readonly [number, number],
  asked: StoreCut,
): PaintPlacement {
  const { canvas } = body
  const now: StoreCut = { store: [canvas.width, canvas.height], box: body.boxStore() }
  const ctx = captureContext(canvas)
  if (!ctx || !('drawImage' in ctx)) {
    throw new Error('munari: the capture canvas has no 2D context, so the raster was not drawn')
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const made = filling(insetOf(asked), { width: asked.box[0], height: asked.box[1] }, painted)
  const target = filling(insetOf(now), { width: now.box[0], height: now.box[1] }, body.size())
  placeRaster(ctx, now.store, image, made, target)
  return target
}
