// Raster carry — the copy of a capture's raster into its re-cut store.
//
// The law: writing `canvas.width` clears the store, and the engine's refill
// lands after the frame that asked (platform.md #12). So a re-cut copies the
// old raster into the new store first: a frame of an older layout, never
// blank. The copy moves the paint from where it lies to where a fresh paint
// of the new store would lie (`replayPlacement`), at that paint's pitch, so a
// sampler maps the box onto it as it does a fresh one (decisions.md #15). Rows and columns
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
// Chrome 159, device scale 2, 2026-12-19). Placed at store ÷ box, a fresh
// paint was itself off: where the canvas snaps to its store, Chrome replays
// at the device scale, and store ÷ box put the far edge of a 110 px box at
// device scale 1.25 half a texel short (probe:native-pitch, Apple M2,
// Chrome 159, 2026-12-20; platform.md #55).
//
// Ownership: the capture canvas (domTextureSource.ts) decides when to re-cut
// and holds the placement, and `drawRaster` places a finished snapDOM raster
// through the same law; this module draws the pixels.

import { captureContext } from './captureMemory'

/**
 * Where a raster lies in a store: the store texel of the box's top-left
 * corner, and the store texels per CSS px at which the box's content lies,
 * on each axis (`replayPlacement`).
 */
export interface RasterPlacement {
  readonly origin: readonly [number, number]
  readonly pitch: readonly [number, number]
}

/**
 * Where a capture's paint lies (`RasterPlacement`), and the store texels per
 * CSS px a sampler maps the box at: the texels cut for the box over its CSS
 * size. A flat pose at the page placement covers exactly those texels on the
 * device grid (decisions.md #22), so the box maps onto them, within half a
 * texel of `pitch` across it. Mapped at `pitch`, a 111.5 px form at device
 * scale 1 drew 0.45 % short of that pose, and 1,610 of its 94,984 pixels
 * differed from the page (gate:gpu, Apple M2, Chrome 159, 2026-12-20).
 */
export interface PaintPlacement extends RasterPlacement {
  readonly footprint: readonly [number, number]
}

/**
 * A capture store as the native replay finds it: `store` texels behind a
 * canvas of `canvas` CSS px whose top-left corner lies at `corner` device px,
 * with the box `pad` CSS px inside the canvas, on a screen of `deviceScale`
 * device px per CSS px.
 */
export interface ReplayCut {
  readonly store: readonly [number, number]
  readonly canvas: readonly [number, number]
  readonly pad: readonly [number, number]
  readonly corner: readonly [number, number]
  readonly deviceScale: number
}

// Device px are snapped from a grid of 2^-20 device px, far finer than the
// 1/64 CSS px layout keeps, so float error cannot move a position across an
// exact rounding tie: a 250 px box at device scale 1.75 padded by 6 texels
// put its far edge at 443.49999999999994 device px, which rounds down,
// stretched the canvas, and moved the far edge 0.49 texel, where the exact
// 443.5 rounds up as Chrome snapped every measured tie (platform.md #55).
const TIE_GRID = 2 ** 20

/**
 * Where Chrome's `drawElementImage` replay lands the box in its store
 * (platform.md #55). Chrome snaps the canvas to device pixels, its edges at
 * round(corner) and round(corner + canvas × deviceScale). When both axes'
 * snapped spans equal the store, the replay lands at the device scale, the
 * page's own pixels. Otherwise it stretches the canvas over the store, at
 * store ÷ canvas. The box's corner lies at the pad's snapped span in device
 * px, scaled by the same ratio as the pitch.
 *
 * Store ÷ box, the law this replaced, is the second branch alone. It put the
 * far edge 0.5 texel off where the canvas snaps to its store but store ÷ box
 * differs from the device scale: a 111.5 px box at device scale 1, and a
 * 110 px box at device scale 1.25.
 */
export function replayPlacement({ store, canvas, pad, corner, deviceScale }: ReplayCut): RasterPlacement {
  const snap = (devicePx: number) => Math.round(Math.round(devicePx * TIE_GRID) / TIE_GRID)
  const span = (axis: 0 | 1, css: number) => snap(corner[axis] + css * deviceScale) - snap(corner[axis])
  const snapsToStore = span(0, canvas[0]) === store[0] && span(1, canvas[1]) === store[1]
  const pitch = snapsToStore
    ? ([deviceScale, deviceScale] as const)
    : ([store[0] / Math.max(1, canvas[0]), store[1] / Math.max(1, canvas[1])] as const)
  const origin = [(span(0, pad[0]) * pitch[0]) / deviceScale, (span(1, pad[1]) * pitch[1]) / deviceScale] as const
  return { origin, pitch }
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
  placement: RasterPlacement,
  target: RasterPlacement,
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
  placement: RasterPlacement,
  target: RasterPlacement,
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
  // drawImage reads an image's source rectangle in its natural size, which an
  // SVG drawn at another size does not have as its width. Read in the drawn
  // size, the last row of a 340 x 214 SVG drawn 642 rows tall lay outside it,
  // and the strip stayed clear (m2, 2026-12-25).
  const [nw, nh] = source instanceof HTMLImageElement ? [source.naturalWidth, source.naturalHeight] : [source.width, source.height]
  const texelW = nw / source.width, texelH = nh / source.height
  if (right < width) ctx.drawImage(source, nw - texelW, 0, texelW, nh, right, y0, width - right, kh)
  if (bottom < height) ctx.drawImage(source, 0, nh - texelH, nw, texelH, x0, bottom, kw, height - bottom)
  if (right < width && bottom < height) {
    ctx.drawImage(source, source.width - 1, source.height - 1, 1, 1, right, bottom, width - right, height - bottom)
  }
  ctx.imageSmoothingEnabled = true
}
