// Surface pixel snap — where a flat /gpu Surface's pose lands on the device
// pixel grid.
//
// The law: a flat pose that gets the snap has its top-left corner pinned to a
// whole device pixel, counted on the page's grid, and its footprint pinned to
// the store's texel count (decisions.md #22, #44). Tilted poses stay exact.
//
// The fault it exists for: a Surface origin off the device grid blurs all of
// its text; an offset of 0.16 px cut edge energy to 0.841 of the native HTML
// (#22, probe:sharpness).
//
// The kernel's pixelGridSnap computes the correction. This module reads the
// viewport and the capture store for it, and surfaceTick.ts decides when a
// pose gets it.

import { pixelGridSnap, type DomTextureSource, type PixelGridSnap } from '@munari/core'
import type { ViewportState } from './host'
import type { SurfacePose } from './surfaceDom'

export function snapSurfacePose(
  x: number,
  y: number,
  size: readonly [number, number],
  viewport: ViewportState,
  source: DomTextureSource,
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
    texelsX: source.canvas.width,
    texelsY: source.canvas.height,
  })
}

export function applyPixelSnap(
  pose: SurfacePose,
  enabled: boolean,
  size: readonly [number, number],
  viewport: ViewportState,
  src: DomTextureSource,
): SurfacePose {
  const flat = (pose.rx ?? 0) === 0 && (pose.ry ?? 0) === 0 && (pose.rz ?? 0) === 0
  if (!enabled || !flat) return pose
  const snap = snapSurfacePose(pose.x, pose.y, size, viewport, src)
  return {
    ...pose,
    x: pose.x + snap.dx,
    y: pose.y + snap.dy,
    sx: (pose.sx ?? 1) * snap.sx,
    sy: (pose.sy ?? 1) * snap.sy,
  }
}
