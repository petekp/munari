// Surface pixel snap — where a flat /gpu Surface's pose lands on the device
// pixel grid.
//
// The law: a flat pose that gets the snap has its top-left corner pinned to a
// whole device pixel, counted on the page's grid, and its footprint pinned to
// the box's texel count in the store (decisions.md #22, #44). Tilted poses stay exact.
//
// The faults it exists for: a Surface origin off the device grid blurs all of
// its text; an offset of 0.16 px cut edge energy to 0.841 of the native HTML
// (#22, probe:sharpness). Pinning a store at another density to its texel
// count resized the Surface: at DPR 1.25 a /gpu form at its page placement
// drew 480 x 166 device px against the page's 400 x 138 (2026-12-07). So a
// pose gets the snap only when its store maps texels one to one onto the
// device pixels it covers, at its own depth and scale.
//
// The kernel's pixelGridSnap computes the correction. This module reads the
// viewport and the capture store for it, and surfaceTick.ts decides when a
// pose gets it.

import { pixelGridSnap, planeScale, type DomTextureSource, type PixelGridSnap } from '@munari/core'
import type { ViewportState } from './host'
import type { SurfacePose } from './surfaceDom'

/** What the pixel-grid snap reads from a viewport and from a capture store. */
type SnapViewport = Pick<ViewportState, 'left' | 'top' | 'width' | 'height' | 'dpr' | 'cameraZ'>
type SnapStore = Pick<DomTextureSource, 'boxStore'>

export function snapSurfacePose(
  x: number,
  y: number,
  size: readonly [number, number],
  viewport: SnapViewport,
  source: SnapStore,
  mag = 1,
): PixelGridSnap {
  return pixelGridSnap({
    x,
    y,
    width: size[0],
    height: size[1],
    mag,
    viewW: viewport.width,
    viewH: viewport.height,
    viewLeft: viewport.left,
    viewTop: viewport.top,
    dpr: viewport.dpr || 1,
    texelsX: source.boxStore()[0],
    texelsY: source.boxStore()[1],
  })
}

/**
 * Whether a store's texels land one to one on the device pixels a pose
 * covers. A source cuts an exact store by rounding the box to a whole CSS px
 * and then the store to a whole texel, so an exact store differs from the
 * footprint by at most (density + 1) / 2 device px, density being device
 * px per CSS px of the box.
 */
function mapsTexelsToDevicePixels(texels: number, footprint: number, cssSize: number): boolean {
  const density = footprint / Math.max(1, cssSize)
  return Math.abs(texels - footprint) <= (density + 1) / 2
}

/**
 * The pose with the pixel-grid snap (decisions.md #22) applied, when it is
 * flat and its store maps texels one to one onto device pixels at its depth
 * and scale; otherwise the pose unchanged.
 */
export function applyPixelSnap(
  pose: SurfacePose,
  enabled: boolean,
  size: readonly [number, number],
  viewport: SnapViewport,
  src: SnapStore,
): SurfacePose {
  const flat = (pose.rx ?? 0) === 0 && (pose.ry ?? 0) === 0 && (pose.rz ?? 0) === 0
  if (!enabled || !flat) return pose
  const mag = planeScale(viewport.cameraZ, pose.z)
  if (!(mag > 0) || !Number.isFinite(mag)) return pose
  const scaleX = pose.sx ?? 1
  const scaleY = pose.sy ?? 1
  const box = [size[0] * Math.abs(scaleX), size[1] * Math.abs(scaleY)] as const
  const dpr = viewport.dpr || 1
  const [texelsX, texelsY] = src.boxStore()
  const direct = mapsTexelsToDevicePixels(texelsX, box[0] * mag * dpr, size[0])
    && mapsTexelsToDevicePixels(texelsY, box[1] * mag * dpr, size[1])
  if (!direct) return pose
  const snap = snapSurfacePose(pose.x, pose.y, box, viewport, src, mag)
  return {
    ...pose,
    x: pose.x + snap.dx,
    y: pose.y + snap.dy,
    sx: scaleX * snap.sx,
    sy: scaleY * snap.sy,
  }
}
