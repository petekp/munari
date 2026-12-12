// Element footprint — the device pixels a kept copy of an element shows: its
// border box rounded out to whole device pixels, with the box inside it.
//
// The law: the page paints an edge that ends partway through a device pixel
// into that whole pixel, so a frame or plane cut at the box drops that row or
// column. A 111.5 px tall form lost its bottom border row on /gpu, 320
// differing pixels at DPR 1 (decisions.md #124, 2026-12-12).
//
// Ownership: both bindings' element capture size what they show from here,
// useElementCapture's frames (elementCapture.tsx) and ElementSurface's plane
// (gpu/elementSurfaceCopy.ts).

import type { ElementCopy } from './elementCopy'
import type { SurfaceContentBox } from './surface/surfaceContentBoxes'

/**
 * The store texels a copy's frame or plane shows: the element's box rounded out to
 * whole device pixels. The page paints an edge that ends partway through a
 * pixel into that whole pixel, so a plane cut at the box drops it
 * (decisions.md #124).
 */
export interface CopyFootprint extends SurfaceContentBox {
  /** Where the element's client rect lies in the store: the box, less how far from the rect the page paints it. */
  readonly element: SurfaceContentBox
}

// A box edge within this many device pixels of a whole pixel lies on it: CSS
// layout snaps to 1/64 px, so float error stays far below it.
const ON_PIXEL = 1 / 1024

/** The copy's box rounded out to the whole device pixels of a store at `dpr`. */
export function copyFootprint({ box, paintShift }: Pick<ElementCopy, 'box' | 'paintShift'>, dpr: number): CopyFootprint {
  const left = Math.floor(box.x * dpr + ON_PIXEL) / dpr
  const top = Math.floor(box.y * dpr + ON_PIXEL) / dpr
  const right = Math.ceil((box.x + box.width) * dpr - ON_PIXEL) / dpr
  const bottom = Math.ceil((box.y + box.height) * dpr - ON_PIXEL) / dpr
  const element = { ...box, x: box.x - paintShift[0], y: box.y - paintShift[1] }
  return { x: left, y: top, width: right - left, height: bottom - top, element }
}

/** Where the page draws `drawn`: `rect`, the element's client rect, carried out to the footprint around its box. */
export function footprintRect(rect: DOMRectReadOnly, drawn: CopyFootprint): DOMRect {
  const { element } = drawn
  const sx = rect.width / element.width
  const sy = rect.height / element.height
  return new DOMRect(rect.x + (drawn.x - element.x) * sx, rect.y + (drawn.y - element.y) * sy, drawn.width * sx, drawn.height * sy)
}
