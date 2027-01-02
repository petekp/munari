// Capture scale — the store scale a /gpu Surface's `resolution` resolves to
// for the box the page shows its slot at.
//
// The law: `resolution="auto"` captures one texel per device pixel the slot
// covers. An ancestor's `transform: scale()` changes how many device pixels
// that is without changing the device scale, so the ratio takes the slot's
// layout scale too, on its larger axis so neither axis is undersampled.
// Read from the device scale alone, a store under `scale(0.75)` at DPR 2 took
// scale 2 for a slot covering 1.5 device px per CSS px: 1.33 texels per device
// pixel on each axis (measured 2026-12-12, gpu-runtime scaledAncestorCheck).
// The three.js binding proposes the same ratio per axis (`slotMagnification`).
//
// Ownership: Surface resolves the scale when its props or the device scale
// change, the hold sync when the content crosses, and the scene placement
// watch when the slot's displayed size changes.

import type { DomTextureSource } from '@munari/core'
import { layoutScale } from '../lib/layoutScale'
import { readSurfaceDevicePixelRatio } from '../primitives/surface/surfaceDevicePixelRatio'
import type { GpuHost } from './host'
import { resolveSurfaceScale } from './surfaceDom'

export interface CaptureScaleProps {
  readonly resolution: 'auto' | 'max' | number
  readonly size: readonly [number, number]
  /** The element whose displayed box the Surface stands for (`RegisteredSurface.placeEl`). */
  readonly placeEl: HTMLElement | null
}

/** The store scale `resolution` asks for, with `'auto'` counting the device pixels the slot covers. */
export function slotCaptureScale({ resolution, size, placeEl }: CaptureScaleProps, devicePixelRatio = readSurfaceDevicePixelRatio()): number {
  if (resolution !== 'auto') return resolveSurfaceScale(resolution, size, devicePixelRatio)
  const [x, y] = placeEl?.isConnected ? layoutScale(placeEl, placeEl.getBoundingClientRect()) : [1, 1]
  return resolveSurfaceScale(resolution, size, devicePixelRatio * Math.max(x, y))
}

/** Applies a pre-read scale to `source` and invalidates `host` when it changed. */
export function applyCaptureScale(source: DomTextureSource | null, host: GpuHost, next: number): void {
  if (!source || source.scale() === next) return
  source.setScale(next)
  host.invalidate()
}

/** Rescales `source` to the scale its Surface asks for, and draws again when it changed. */
export function syncCaptureScale(source: DomTextureSource | null, host: GpuHost, props: CaptureScaleProps, devicePixelRatio?: number): void {
  if (!source) return
  applyCaptureScale(source, host, slotCaptureScale(props, devicePixelRatio))
}
