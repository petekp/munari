// Capture placement — where a capture canvas pads its box, and where the
// native replay then lands the box in the store.
//
// The law: the pad lands the box on its whole texels of pad at the pitch the
// native replay will use (`replayPlacement`, platform.md #55). A store cut at
// the device scale is padded by as many device px, so its canvas snaps to it
// and the box's corner lies on a whole device px whether the host is parked
// or rides the scene's projection, and the replay lands it alike in both.
// Any other store stretches over its canvas and is padded at its own pitch.
//
// The fault: padded at the store's own pitch, the measured law stretches
// 6,076 of 28,800 padded boxes cut at device scales 1 to 3 over their
// stores, off the page's pixels, and puts a 61.25 px box at device scale
// 1.25 0.47 texel apart parked and riding. Padded by device px, every box
// `probe:native-pitch` measured snapped, ties included (platform.md #55,
// 2026-12-20).
//
// Ownership: the capture canvas (domTextureSource.ts) cuts the store and the
// pad's texels and lays the host out; this module computes the pad's CSS px
// and the placement of a fresh paint.

import { roundDevicePx } from '../mapping/devicePx'
import { replayPlacement, type PaintPlacement } from './rasterCarry'
import type { TextureStore } from './textureStorage'

/** A capture canvas's box of `box` CSS px, cut to `store` texels with `inset` texels of pad on each side. */
export interface CaptureCut {
  readonly box: readonly [number, number]
  readonly store: TextureStore
  readonly inset: readonly [number, number]
}

const deviceScale = () => globalThis.devicePixelRatio || 1

/** The pad's CSS px on each axis: `inset` texels at the pitch the native replay will use. */
export function capturePad({ box: [width, height], store, inset }: CaptureCut): readonly [number, number] {
  const scale = deviceScale()
  const cutAtDeviceScale = roundDevicePx(width * scale) === store.width && roundDevicePx(height * scale) === store.height
  return cutAtDeviceScale
    ? [inset[0] / scale, inset[1] / scale]
    : [(inset[0] * width) / store.width, (inset[1] * height) / store.height]
}

/**
 * Where a fresh paint of `cut`, padded by `pad` CSS px, lies in its store.
 * Both engines place a paint here, so their receipts and carries agree.
 * Parked, the native host stands at the viewport origin and its margin draws
 * it back by the pad (parking.ts), so its corner lies at minus the pad.
 * Riding the scene's projection (nativeRoute.ts), Chrome snaps it in its own
 * space, from a corner of 0. A store cut at the device scale has its pad in
 * whole device px, so either corner gives this placement. A host docked
 * under an ancestor that contains fixed boxes stands elsewhere, and this
 * cannot see that.
 */
export function freshPlacement({ box: [width, height], store, inset }: CaptureCut, [x, y]: readonly [number, number]): PaintPlacement {
  const scale = deviceScale()
  const replayed = replayPlacement({
    store: [store.width + 2 * inset[0], store.height + 2 * inset[1]],
    canvas: [width + 2 * x, height + 2 * y],
    pad: [x, y],
    corner: [-x * scale, -y * scale],
    deviceScale: scale,
  })
  return { ...replayed, footprint: [store.width / Math.max(1, width), store.height / Math.max(1, height)] }
}
