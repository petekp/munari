// The page's paint position — where Chrome paints a letter that sits
// inside layers with their own transforms.
//
// The law: Blink rounds the layout offset of each element that has a
// transform to a whole device pixel, after putting it on the 1/64 px
// layout grid, and applies the transforms after that rounding, so they
// stay exact. A box inside such an ancestor paints at the sum of the two
// rounded offsets, not at the rounded sum (platform.md #46).
//
// The fault it exists for: the scene snapped each letter's center once,
// from the canvas's center, so a letter whose two offsets round apart sat
// a pixel off the page. With the letters' pose held at identity,
// gate:handoff-fidelity's scene/logo-still differed on 1,520 px at Δ217
// at DPR 1. Placed by this law, with the hops on whole CSS pixels, the
// tilt, scale and float at zero, and the scene's hop and dodge fixes of
// 24707d51, 15 of 16 page-to-scene rows over four runs differed by at most
// Δ1 at DPR 1 and 2 (2026-12-08).
//
// A hop that only translates also stands on the device grid: the library
// offsets the letter's page slot by deviceGridOffset of the page's summed
// translation, the hop plus the float (surfacePageSlotDeviceGrid.ts). A hop
// that turns or scales gets no offset. With the drift between device pixels
// and the tilt, scale and float at zero (`?probe=upright`), page and scene
// differed on 1,775 px at Δ124 at DPR 1 before the scene added that offset,
// and on about 1,050 px of letter edges at Δ1 after it (m2, Chrome 159,
// 2026-12-10). Those letters never landed upright, so `tilt === 0` below
// stayed false (decisions.md #115).
//
// Logo.tsx measures the two offsets from the page's layout, logo.css gives the
// slot and the letter their transforms, and LetterDrive in logoScene.tsx
// places the mesh.

import { deviceGridOffset } from '@petepetrash/munari/advanced'
import type { LetterHop } from './logoMotion'

const toDevicePixel = (v: number, dpr: number) => Math.round(Math.round(v * dpr * 64) / 64)

/** Where the page paints a box laid out `inner` CSS px from an ancestor
 *  that sits `outer` CSS px into the viewport, both with transforms. */
export function paintedOffset(outer: number, inner: number, dpr: number): number {
  return (toDevicePixel(outer, dpr) + toDevicePixel(inner, dpr)) / dpr
}

/** The parts of a letter's measured box that place its paint, CSS px. */
interface PaintedBox { readonly cx: number; readonly cy: number; readonly w: number; readonly h: number; readonly slotX: number; readonly slotY: number; readonly insetX: number; readonly insetY: number }

/** How far the page paints a letter from its box centre moved by its exact
 *  hop and float, CSS px, x right and y down. */
export function paintedCorrection(box: PaintedBox, hop: LetterHop, float: number, fontPx: number, dpr: number): readonly [number, number] {
  const translates = hop.tilt === 0 && hop.scale === 1
  return [
    paintedOffset(box.slotX, box.insetX, dpr) + box.w / 2 - box.cx + (translates ? deviceGridOffset(hop.dx * fontPx, dpr) : 0),
    paintedOffset(box.slotY, box.insetY, dpr) + box.h / 2 - box.cy + (translates ? deviceGridOffset((hop.dy + float) * fontPx, dpr) : 0),
  ]
}
