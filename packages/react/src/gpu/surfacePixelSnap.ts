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
// A box drawn from part of its store, as an ElementSurface's element is,
// snaps the store: the texel grid covers the store, and the copy sits in it
// at the element's sub-pixel phase (decisions.md #123, #124). Snapping the
// box would round that phase away and blur every glyph by the fraction.
//
// The kernel's pixelGridSnap computes the correction. This module reads the
// viewport and the capture store for it, and surfaceTick.ts decides when a
// pose gets it.

import { pixelGridSnap, planeScale, type DomTextureSource, type PixelGridSnap } from '@munari/core'
import type { SurfaceContentBox } from '../primitives/surface/surfaceContentBoxes'
import type { GpuSurfaceTexture } from './gpuGeometry'
import type { ViewportState } from './host'
import type { SurfacePose } from './surfaceDom'

/** What the pixel-grid snap reads from a viewport and from a capture store. */
type SnapViewport = Pick<ViewportState, 'left' | 'top' | 'width' | 'height' | 'dpr' | 'cameraZ'>
type SnapStore = Pick<DomTextureSource, 'boxStore'>

/** A box drawn from part of its store: the box's CSS px inside a store of `store` CSS px. */
export interface StoreContent { readonly box: SurfaceContentBox; readonly store: readonly [number, number] }

/** The part of its store the uploaded paint draws; null when it draws the whole store. */
export function storeContent(tex: Pick<GpuSurfaceTexture, 'content'> | null, source: Pick<DomTextureSource, 'size'>): StoreContent | null {
  const box = tex?.content() ?? null
  return box && { box, store: source.size() }
}

/** From the box's center to the store's, in scene units at a box scale of `sx` x `sy`. */
function toStoreCenter({ box, store }: StoreContent, sx: number, sy: number): readonly [number, number] {
  return [(store[0] / 2 - box.x - box.width / 2) * sx, -(store[1] / 2 - box.y - box.height / 2) * sy]
}

/** `snapSurfacePose` for a box of `size` centered at `x`, `y`, snapping its store when it is part of one. */
export function snapStorePose(
  x: number, y: number, size: readonly [number, number], content: StoreContent | null, viewport: SnapViewport, source: SnapStore, mag = 1,
): PixelGridSnap {
  if (!content) return snapSurfacePose(x, y, size, viewport, source, mag)
  const [dx, dy] = toStoreCenter(content, 1, 1)
  const snap = snapSurfacePose(x + dx, y + dy, content.store, viewport, source, mag)
  return { ...snap, dx: snap.dx - dx * (snap.sx - 1), dy: snap.dy - dy * (snap.sy - 1) }
}

/** `applyPixelSnap` for a box that is part of its store: the store's corner lands on the grid and the box keeps its place in it. */
export function applyStorePixelSnap(
  pose: SurfacePose, enabled: boolean, size: readonly [number, number], content: StoreContent | null, viewport: SnapViewport, src: SnapStore,
): SurfacePose {
  if (!content) return applyPixelSnap(pose, enabled, size, viewport, src)
  const scaleX = pose.sx ?? 1
  const scaleY = pose.sy ?? 1
  const [dx, dy] = toStoreCenter(content, scaleX, scaleY)
  const store = applyPixelSnap({ ...pose, x: pose.x + dx, y: pose.y + dy }, enabled, content.store, viewport, src)
  return { ...store, x: store.x - dx * ((store.sx ?? 1) / scaleX), y: store.y - dy * ((store.sy ?? 1) / scaleY) }
}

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
