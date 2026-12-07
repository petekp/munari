// Raster draw — a finished raster put into the capture store.
//
// The law: the raster's box lands on the store's box, carried by the ratio
// between the box it was asked for and the box now, with each pad around it;
// a store that cannot be drawn into fails the capture rather than completing it.
//
// Ownership: `rasterizedSource` decides whether a finished raster is
// published; this module only draws the one it publishes.

import { captureContext } from './domTextureSource'
import type { RasterImage } from './rasterizedSource'

/**
 * Put a finished raster into the store.
 *
 * `askedFor` is the store this image was rastered for. It is usually the
 * store now, and then this is a 1:1 blit at the origin — the native
 * engine's replay law (platform.md #8), and the reason an element smaller
 * than its host lands small instead of being stretched across it.
 *
 * When the store moved WHILE the raster was being made, the image's box is
 * carried onto the new box by the ratio between them. A pad is a fixed number
 * of texels, so scaling the whole store instead would slide the box inward. A box that moves
 * every frame is the normal case during a lift, and a raster that always
 * arrives one frame late must still cover the store: drawn at its natural
 * size into a store that grew, it would leave the rest cleared, and the
 * texture would flicker between a full frame and a partial one.
 *
 * Throws when the store cannot be drawn into, so the capture fails instead
 * of publishing a receipt for pixels that never arrived. With a null
 * context this once returned quietly and the caller reported a completed
 * paint (reproduced 2026-09-27 by fault injection, decisions.md #60).
 */
export function drawRaster(
  canvas: HTMLCanvasElement,
  image: RasterImage,
  askedFor: readonly [number, number],
  askedBox: readonly [number, number],
  box: readonly [number, number],
): void {
  const ctx = captureContext(canvas)
  if (!ctx || !('drawImage' in ctx)) {
    throw new Error('munari: the capture canvas has no 2D context, so the raster was not drawn')
  }
  const kx = box[0] / Math.max(1, askedBox[0])
  const ky = box[1] / Math.max(1, askedBox[1])
  const x = (canvas.width - box[0]) / 2 - ((askedFor[0] - askedBox[0]) / 2) * kx
  const y = (canvas.height - box[1]) / 2 - ((askedFor[1] - askedBox[1]) / 2) * ky
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(image, x, y, image.width * kx, image.height * ky)
}
