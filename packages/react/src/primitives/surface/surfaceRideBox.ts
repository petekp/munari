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
// The transform scales the host's own box, the source's size, onto the ride
// box. The fault: the ride divided by the Surface's measured size, so a form
// 186.5 px tall, in a host the source rounds to 187 px, was stretched by
// 187/186.5 and differed from the page on up to 18,783 px
// (gate:handoff-fidelity fixture/root/offset-half, 2026-12-06).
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

/** The host's transform: its box drawn onto the ride box, in host space. */
export function rideTransform({ space, slot, size: [w, h], density: [density, densityY], texels: [texelsX, texelsY], dpr, view: [viewW, viewH] }: RideBoxInput): string {
  const [spaceX, spaceY] = hostSpaceScale(space)
  const mx = slot.width * spaceX / w, my = slot.height * spaceY / h
  const onto = (left: number, top: number, width: number, height: number) => `matrix(${width / w},0,0,${height / h},${left},${top})`
  // The grid belongs to the screen, so only a block square to it has
  // texels to land on; content a block turns crosses them at an angle.
  const nearOneToOne = Math.abs(w * density - slot.width * spaceX * dpr) <= density &&
    Math.abs(h * densityY - slot.height * spaceY * dpr) <= densityY
  if (!hostSpaceUpright(space) || !nearOneToOne) return onto(slot.x, slot.y, slot.width, slot.height)
  const cx = space.e + space.a * (slot.x + slot.width / 2), cy = space.f + space.d * (slot.y + slot.height / 2)
  const a = pixelGridSnap({ x: (cx - viewW / 2) / mx, y: 0, width: w, height: h, mag: mx, viewW, viewH, dpr, texelsX, texelsY })
  const b = pixelGridSnap({ x: 0, y: (viewH / 2 - cy) / my, width: w, height: h, mag: my, viewW, viewH, dpr, texelsX, texelsY })
  const width = slot.width * a.sx, height = slot.height * b.sy
  return onto(
    slot.x + slot.width / 2 + a.dx * mx / spaceX - width / 2,
    slot.y + slot.height / 2 - b.dy * my / spaceY - height / 2,
    width,
    height,
  )
}
