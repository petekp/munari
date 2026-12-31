// The rasterizer contract — what an engine with no HTML-in-canvas hands the
// rasterized source: an element drawn at a per-axis scale, as an image that
// reports its own size.
//
// The law and the fault it answers are on `ElementRasterizer`. Ownership:
// rasterizedSource.ts parks the subtree and paces captures, rasterDraw.ts
// lands the image in the store, and the engine (snapDOM in the binding)
// supplies the pixels.

import type { ElementSelection } from './textSelection'

/**
 * Render a laid-out element at a given per-axis scale.
 *
 * `scaleX`/`scaleY` are backing-store pixels per CSS pixel, independently:
 * the LOD ladder spends texels per axis, so a panel seen edge-on is supplied
 * densely across and sparsely down, and `storeForBox` carries a store
 * forward while a box moves rather than reallocating every frame — so
 * neither axis is a whole number and the two are routinely unequal.
 *
 * The image lands at the store's origin at its NATURAL size, exactly as the
 * native engine's replay does (platform.md #8: a capture at scale k lands at
 * k x position and k x size). A rasterizer must therefore return the element
 * at `its own box x scale`, never the element stretched to fill a requested
 * output — the two agree only while the element exactly fills its host.
 *
 * The fault this signature exists for, measured 2026-09-11: a rasterizer
 * told only a single density answered at its own size and the source
 * stretched that into the store, resampling the whole capture by a
 * different non-integer factor on each axis. It reads as text that has
 * moved, changed weight and shifted colour against the same content on the
 * page — a card's body text 3px low and 28% heavier, its checkbox border
 * covering twice the pixels.
 *
 * Rejecting is a first-class answer: the source keeps its last texture and
 * receipt, and reports through `onError`.
 *
 * A plain function is a complete rasterizer. It is handed no selection, and a
 * changed selection asks it for no capture.
 */
export interface ElementRasterizer {
  (element: HTMLElement, scaleX: number, scaleY: number, options?: RasterizeOptions): Promise<RasterImage>
  /**
   * Loads what this rasterizer draws a selection with, once text in a source is
   * first selected. Having it says that the rasterizer draws
   * `options.selection`, so the source captures again when the selection changes.
   */
  readonly loadSelection?: () => Promise<void>
  /**
   * Called once with each image this rasterizer returned, after the source has
   * drawn it, dropped it or failed to draw it. A rasterizer that makes an image
   * per capture frees it here. One that keeps its image leaves this out.
   */
  readonly release?: (image: RasterImage) => void
  /** Whether this rasterizer leaves `element` out of its image. A canvas that is left out needs no new picture when it is drawn. */
  readonly leavesOut?: (element: Element) => boolean
}

export interface RasterizeOptions {
  /** The selection the page shows inside the element, which a copy of it lacks. */
  readonly selection?: ElementSelection | null
}

/**
 * An image that reports its own pixel size.
 *
 * `CanvasImageSource` also admits `VideoFrame` (which measures in
 * `codedWidth`) and `SVGImageElement` (whose `width` is an animated length).
 * The source has to compare what it asked for against what arrived, so a
 * rasterizer answers with something it can simply measure.
 */
export type RasterImage = Exclude<CanvasImageSource, VideoFrame | SVGImageElement>
