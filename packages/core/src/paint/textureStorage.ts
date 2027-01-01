// When the DIMENSIONS invalidate GPU storage.
//
// Three allocates a texture's GPU storage once, at first-upload size,
// and every later upload writes into that allocation and never
// reallocates when the source's dimensions change: WebGPU copies at
// the GPUTexture's stored extent, and the WebGL 2 fallback calls
// texStorage2D once and texSubImage2D (at the source's current size)
// after. (The mip count bakes at
// that same allocation. The binding's source runtime chooses it.)
//
// So a source canvas that changes size silently desynchronizes from
// its own texture. On WebGL, a grow is rejected by the driver
// (`GL_INVALID_VALUE: glTexSubImage2DRobustANGLE: Offset overflows
// texture dimensions`) and the texture keeps its stale texels; a
// shrink SUCCEEDS, writing the new image into one corner of the old
// allocation and leaving the previous raster on screen around it.
// Neither raises in JS. Both look like a paint bug.
//
// The predicate is deliberately not a schedule. An earlier policy
// deferred the reallocation to "the first upload after the resize's
// paint lands" — correct for the occasional resize it was written
// for, unreachable for a continuous one, because the deferral mark
// was re-armed by the resize commit every frame and chased the paint
// counter forever. Comparing the allocation to the store at upload
// time has no mark to re-arm and cannot be outrun.

import { roundDevicePx } from '../mapping/devicePx'
import { MAX_TEXTURE_EDGE } from './lodTier'

export interface TextureStore {
  width: number
  height: number
}

/**
 * Whether this upload needs fresh GPU storage: true unless the current
 * allocation is exactly the source's backing store. `null` means
 * nothing has been allocated yet.
 *
 * Ask on every upload — it is a comparison, and a Surface that is not
 * resizing is told no.
 */
export function uploadNeedsRealloc(
  allocated: TextureStore | null,
  store: TextureStore,
): boolean {
  if (!allocated) return true
  return allocated.width !== store.width || allocated.height !== store.height
}

/**
 * How far the raster density may drift from the one that was asked for
 * before the backing store is re-cut. ±40%: at the low end a Surface is
 * carrying about half the texels per axis it wants, which is the point
 * where measured text goes visibly soft; at the high end it is oversupplied,
 * which costs memory and nothing else.
 */
export const DENSITY_BAND = 1.4

/**
 * The backing store to raster a `width × height` CSS-px box into at a target
 * density of `density` device px per CSS px — given the store there is now.
 *
 * Returns `current` UNCHANGED whenever the density it already implies
 * (`store / box`, per axis) is inside the band. Only a drift outside it cuts
 * a new store, exactly sized.
 *
 * **Why the store stops tracking the box.** Writing `canvas.width` CLEARS
 * the backing store, and the repaint that refills it is the compositor's to
 * schedule — it lands after the frame that asked. A Surface resized on every
 * frame therefore has a *blank* canvas at every upload: a browser resize
 * probe measured coverage 0/576 on 38 of 40 frames, with two repeated-width
 * frames as the only exceptions (platform.md #12). (This is what the
 * immutable-storage bug above was hiding: the uploads GL rejected were
 * blank, so the stale texels it kept were the only thing on screen.)
 *
 * A canvas is not a framebuffer that has to match its box. The replay is
 * auto-scaled by the backing/CSS ratio (platform.md #8), so a store that is
 * merely CLOSE to the box rasters the same content at a slightly different
 * density — and density is a budget this library already spends deliberately
 * (the LOD ladder). Letting it float inside a band converts a per-frame
 * clear into a handful of them, and the element keeps its pixels across
 * every frame in between.
 *
 * Note what does NOT drift: the box. The subtree still lays out at exactly
 * the CSS size it was given, every frame, which is the whole point of a
 * resizable Surface. Only the number of texels spent on the answer floats.
 */
export function storeForBox(
  width: number,
  height: number,
  density: number,
  current: TextureStore | null,
): TextureStore {
  const exact = {
    width: Math.max(1, roundDevicePx(width * density)),
    height: Math.max(1, roundDevicePx(height * density)),
  }
  if (!current) return exact
  const dx = current.width / Math.max(1, width)
  const dy = current.height / Math.max(1, height)
  const lo = density / DENSITY_BAND
  const hi = density * DENSITY_BAND
  const inBand = dx >= lo && dx <= hi && dy >= lo && dy <= hi
  return inBand ? current : exact
}

// Bilinear filtering reads one texel past a sample's own, so one clear texel
// past the ink is enough at any magnification.
const CLEAR_TEXELS = 1

/**
 * The texels of pad on one side of a box `css` px wide stored in `texels`,
 * for ink `outset` CSS px outside it. One clear texel past the ink lets a
 * magnified plane filter the ink's outer edge, which would otherwise end hard
 * at the plane's edge (decisions/chrome-pad.md #97). The pad then rounds up to a
 * whole CSS px wherever that is a whole texel count: a layout that snaps to CSS
 * px, as under an emulated device scale, moved a box padded by 24.5 CSS px one
 * texel from where the store places it (gate:gpu-flight-handoff, 2026-12-11).
 */
export function padTexels(outset: number, texels: number, css: number): number {
  if (outset <= 0) return 0
  const perCss = texels / css
  const wholeCss = Math.ceil((Math.ceil(outset * perCss - 1e-6) + CLEAR_TEXELS) / perCss - 1e-6)
  return Math.min(Math.ceil(wholeCss * perCss - 1e-6), (MAX_TEXTURE_EDGE - texels) >> 1)
}
