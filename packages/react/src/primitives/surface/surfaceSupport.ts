// Support — the one question a consumer asks before deciding which tree to
// render at all.
//
// Without a capture engine that can run here, a declared page presentation
// stays visible. A scene can still arm a gesture that the canvas cannot
// finish, because the transition it armed can only be finished by a renderer
// that will never arrive, and no further input can leave that state.
//
// The fault, 2026-08-23: three lab scenes each hit that in a different
// shape — the knobs panel's carry and resize had no consumer, genie's
// minimize waited on `air[id]`, flight's drag waited on `flight.current`.
// All three had a correct capability answer available to them already, in
// the handle's `supported` state, seeded at store creation. All three
// reached past it and wrote `useMemo(() => detectHtmlInCanvas()
// .drawElementImage, [])` instead, because the branch is decided ABOVE the
// Surface and reading it through a handle's state did not look like where
// that answer lived. Three scenes, three misses.
//
// The split: `detectHtmlInCanvas()` in core stays the raw platform
// measurement and reports both trial entry points. This asks the INSTALLED
// CAPTURE ENGINE, which is the question a Surface actually has — a browser
// with no trial and snapDOM installed answers `false` to the probe and
// `true` here, and the Surface works.

import { useSyncExternalStore } from 'react'
import { captureAvailable } from '@munari/core'

/** What `useSurfaceStatus().reason` and the development warning say when no engine can run. */
export const CAPTURE_UNAVAILABLE_REASON =
  'No capture engine is available. Use Chrome 157+ (or enable Chrome\'s CanvasDrawElement flag / ' +
  'HTML-in-canvas origin trial), or call enableSnapdomCapture() from @petepetrash/munari/snapdom.'

let warnedCaptureUnavailable = false

/** One console.warn per page; the caller decides whether this is a development runtime. */
export function warnCaptureUnavailableOnce(): void {
  if (warnedCaptureUnavailable) return
  warnedCaptureUnavailable = true
  console.warn(`[munari] ${CAPTURE_UNAVAILABLE_REASON}`)
}

/**
 * Can a Surface capture its DOM for the scene in this browser?
 *
 * Safe anywhere, including Node — every engine's `available()` answers
 * `false` rather than throwing when there is no DOM at all.
 *
 * For events, effects and diagnostics. Branching a RENDER on this is a
 * hydration mismatch on any server-rendered page; use the hook.
 */
export function supportsCapture(): boolean {
  return captureAvailable()
}

// The server and the first client render must agree, and the server's
// answer is always `false`. `useSyncExternalStore` is what buys that: React
// takes `getServerSnapshot` for both, then re-renders with the real
// snapshot once mounted. A `useMemo` or a plain call in the render body
// would answer `true` on the client's first pass and tear the hydration.
const subscribe = () => () => {}
const unsupported = () => false

/**
 * The render-safe reading: `false` on the server and through hydration,
 * then the real answer.
 *
 * A capability cannot change under a mounted page — an engine installed
 * after a Surface mounts does not reach it (`setCaptureEngine`) — so this
 * never updates more than once.
 */
export function useCaptureSupport(): boolean {
  return useSyncExternalStore(subscribe, supportsCapture, unsupported)
}

/** What `Surface` uses to decide what to do when `live` runs on a non-following engine. */
export type SurfaceLiveFallback = 'freeze' | 'page'

/** What `SurfaceCanvas` does on a software/fallback GPU adapter. */
export type SurfaceSoftwareRendering = 'page' | 'allow'

/** What `useSurfaceStatus().reason` says when a live Surface stays on the page for a non-following engine. */
export const LIVE_FALLBACK_PAGE_REASON =
  'This capture engine does not follow live updates; keeping live content on the page.'

/** What `useSurfaceStatus().reason` and `<Loading>` say when a software GPU skips canvas rendering. */
export const SOFTWARE_RENDERING_SKIPPED_REASON =
  'Software GPU rendering skipped; keeping content on the page.'

export interface GpuAdapterFallbackProbe {
  readonly info?: { readonly isFallbackAdapter?: boolean }
  readonly isFallbackAdapter?: boolean
}

/**
 * Whether `adapter` is a software/fallback GPU adapter (`info.isFallbackAdapter`
 * in current WebGPU, or legacy `adapter.isFallbackAdapter`).
 */
export function isFallbackGpuAdapter(adapter: GpuAdapterFallbackProbe): boolean {
  if (adapter.info && 'isFallbackAdapter' in adapter.info) {
    return Boolean(adapter.info.isFallbackAdapter)
  }
  return Boolean(adapter.isFallbackAdapter)
}
