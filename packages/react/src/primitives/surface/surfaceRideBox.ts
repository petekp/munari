// The ride box — where the warm rig stands a capture host over its page slot
// so the host's texels land on the display's pixels.
//
// The law: a capture drawn near 1:1 over the page is snapped to the pixel
// grid (`pixelGridSnap`), so its corner and pitch match what the page paints;
// anything else is stretched onto the slot. Chrome draws a host in its own
// space, from a corner of 0, so its box covers a whole number of device px
// there. The snapped transform therefore scales that whole-pixel box, and a
// host whose store holds the same count rides at a scale of exactly 1. The
// fault: scaled from its fractional box, a form 224.17 px tall rode at
// 673 / 672.5, and its text differed from the page on 33,708 px at device
// scale 3 (gate:handoff-fidelity fixture/root/offset-half, m2, 2026-12-25).
//
// A `size` the developer rounded to a whole CSS px is the slot's own box, not a
// magnified one, so the host keeps its size from the slot's corner. The fault:
// a 163 px source over a 162.34 px button at DPR 2 was stretched into the slot,
// and the ride's text differed from the page on 4,464 px (gate:handoff-fidelity
// scene/candidates, 2026-12-05 and 2026-12-25).
//
// The page's raster proposal reads magnification to a layout unit, so float
// error in a measured box cuts no new store. The fault: a form 187.5 px tall
// in a source of another height read as a magnification at DPR 2, so every
// lift re-cut the store and the scene's first LOD proposal cut it back a frame
// later (probe:lift-recuts, root/offset-half, 2026-12-06).
//
// Ownership: Surface.tsx decides when the rig rides and proposes the raster;
// this module measures the magnification and places the rig.

import { pixelGridSnap, roundDevicePx } from '@munari/core'
import { texelsMapToPixels } from '../../lib/texelsMapToPixels'
import { hostSpaceScale, hostSpaceUpright, type HostSpaceBox } from './surfaceHostSpace'
import type { SurfaceSize } from './surfaceSourceRuntime'

export interface RideBoxInput {
  /** The host's coordinate space (`hostSpace`). */
  space: DOMMatrix
  /** The page slot in that space. */
  slot: HostSpaceBox
  /** The source's CSS size: the box the host is laid out at. */
  size: SurfaceSize
  /** The store's raster scale, both axes. */
  density: readonly [number, number]
  /** The store's own texel counts, never `size * density` (`PixelGridInput`). */
  texels: readonly [number, number]
  dpr: number
  /** The viewport, CSS px. */
  view: readonly [number, number]
}

// Chrome lays boxes out in 1/64 CSS px, so a smaller difference is float error.
const LAYOUT_UNIT = 1 / 64

/** The slot at the source's size, where the two differ only by rounding to a whole CSS px. */
function slotForSource(slot: HostSpaceBox, [w, h]: SurfaceSize): HostSpaceBox {
  const along = (page: number, source: number) => Math.abs(page - source) < 1 ? source : page
  return { x: slot.x, y: slot.y, width: along(slot.width, w), height: along(slot.height, h) }
}

/** How much the page magnifies the source along each of the block's axes. */
export function slotMagnification(space: DOMMatrix, measured: HostSpaceBox, size: SurfaceSize): readonly [number, number] {
  const [w, h] = size
  const slot = slotForSource(measured, size)
  const [spaceX, spaceY] = hostSpaceScale(space)
  const along = (page: number, source: number) => Math.abs(page - source) <= LAYOUT_UNIT ? 1 : page / source
  return [along(slot.width * spaceX, w), along(slot.height * spaceY, h)]
}

/** The host's transform: its box drawn onto the ride box, in host space. */
export function rideTransform({ space, slot: measured, size, density: [density, densityY], texels: [texelsX, texelsY], dpr, view: [viewW, viewH] }: RideBoxInput): string {
  const [w, h] = size
  const slot = slotForSource(measured, size)
  const [spaceX, spaceY] = hostSpaceScale(space)
  const mx = slot.width * spaceX / w, my = slot.height * spaceY / h
  const onto = (left: number, top: number, width: number, height: number) => `matrix(${width / w},0,0,${height / h},${left},${top})`
  // The grid belongs to the screen, so only a block square to it has
  // texels to land on; content a block turns crosses them at an angle.
  const nearOneToOne = texelsMapToPixels(w * density, slot.width * spaceX * dpr, w) &&
    texelsMapToPixels(h * densityY, slot.height * spaceY * dpr, h)
  if (!hostSpaceUpright(space) || !nearOneToOne) return onto(slot.x, slot.y, slot.width, slot.height)
  const cx = space.e + space.a * (slot.x + slot.width / 2), cy = space.f + space.d * (slot.y + slot.height / 2)
  const a = pixelGridSnap({ x: (cx - viewW / 2) / mx, y: 0, width: w, height: h, mag: mx, viewW, viewH, dpr, texelsX, texelsY })
  const b = pixelGridSnap({ x: 0, y: (viewH / 2 - cy) / my, width: w, height: h, mag: my, viewW, viewH, dpr, texelsX, texelsY })
  const width = slot.width * a.sx, height = slot.height * b.sy
  const drawn = (css: number) => Math.max(1, roundDevicePx(css * dpr)) / dpr
  const left = slot.x + slot.width / 2 + a.dx * mx / spaceX - width / 2
  const top = slot.y + slot.height / 2 - b.dy * my / spaceY - height / 2
  return `matrix(${width / drawn(w)},0,0,${height / drawn(h)},${left},${top})`
}
