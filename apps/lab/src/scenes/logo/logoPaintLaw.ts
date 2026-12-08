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
// from the canvas's center, so on a canvas 513 px tall every letter sat
// half a pixel off the grid, and a letter whose two offsets round apart sat
// one more pixel off. With the letters' pose held at identity,
// gate:handoff-fidelity's scene/logo-still differed on 1,520 px at Δ217
// at DPR 1; placed by this law, page-to-scene differed by at most Δ3 at
// DPR 1 and 2 (2026-12-08).
//
// Logo.tsx measures the two offsets from the page's layout, logo.css gives the
// slot and the letter their transforms, and LetterDrive in logoScene.tsx
// places the mesh.

const toDevicePixel = (v: number, dpr: number) => Math.round(Math.round(v * dpr * 64) / 64)

/** Where the page paints a box laid out `inner` CSS px from an ancestor
 *  that sits `outer` CSS px into the viewport, both with transforms. */
export function paintedOffset(outer: number, inner: number, dpr: number): number {
  return (toDevicePixel(outer, dpr) + toDevicePixel(inner, dpr)) / dpr
}
