// The ride box — where the warm rig stands a capture host over its page slot
// so the host's texels land on the display's pixels.
//
// The law: a capture drawn near 1:1 over the page is snapped to the pixel
// grid (`pixelGridSnap`), so its corner and pitch match what the page paints;
// anything else is stretched onto the slot. A source's box is whole CSS px
// while the page box need not be, so "near 1:1" allows one CSS px of the
// source, which is `density` texels. The fault: with one texel of tolerance,
// a 163 px source over a 162.34 px button at DPR 2 (1.32 texels apart) was
// stretched into the slot, and the ride's text differed from the page on
// 4,464 px (gate:handoff-fidelity, 2026-12-05).
//
// Ownership: Surface.tsx decides when the rig rides and proposes the raster;
// this module only places it.

import { pixelGridSnap } from '@munari/core'
import { hostSpaceScale, hostSpaceUpright, type HostSpaceBox } from './surfaceHostSpace'
import type { SurfaceSize } from './surfaceSourceRuntime'

export interface RideBoxInput {
  /** The host's coordinate space (`hostSpace`). */
  space: DOMMatrix
  /** The page slot in that space. */
  slot: HostSpaceBox
  /** The source's CSS size. */
  size: SurfaceSize
  /** The store's raster scale, both axes. */
  density: readonly [number, number]
  /** The store's own texel counts, never `size * density` (`PixelGridInput`). */
  texels: readonly [number, number]
  dpr: number
  /** The viewport, CSS px. */
  view: readonly [number, number]
}

/** The box, in host space, to draw the source's full size into. */
export interface RideBox {
  left: number
  top: number
  width: number
  height: number
}

export function rideBox({ space, slot, size: [w, h], density: [density, densityY], texels: [texelsX, texelsY], dpr, view: [viewW, viewH] }: RideBoxInput): RideBox {
  const [spaceX, spaceY] = hostSpaceScale(space)
  const mx = slot.width * spaceX / w, my = slot.height * spaceY / h
  const box = { left: slot.x, top: slot.y, width: slot.width, height: slot.height }
  // The grid belongs to the screen, so only a block square to it has
  // texels to land on; content a block turns crosses them at an angle.
  const nearOneToOne = Math.abs(w * density - slot.width * spaceX * dpr) <= density &&
    Math.abs(h * densityY - slot.height * spaceY * dpr) <= densityY
  if (!hostSpaceUpright(space) || !nearOneToOne) return box
  const cx = space.e + space.a * (slot.x + slot.width / 2), cy = space.f + space.d * (slot.y + slot.height / 2)
  const a = pixelGridSnap({ x: (cx - viewW / 2) / mx, y: 0, width: w, height: h, mag: mx, viewW, viewH, dpr, texelsX, texelsY })
  const b = pixelGridSnap({ x: 0, y: (viewH / 2 - cy) / my, width: w, height: h, mag: my, viewW, viewH, dpr, texelsX, texelsY })
  const width = slot.width * a.sx, height = slot.height * b.sy
  return {
    left: slot.x + slot.width / 2 + a.dx * mx / spaceX - width / 2,
    top: slot.y + slot.height / 2 - b.dy * my / spaceY - height / 2,
    width,
    height,
  }
}
