// Direct media eligibility — decides whether a `/gpu` Surface's content is a
// single plain `<img>` or `<video>` that can be drawn straight to a 2D backing
// store without HTML-in-Canvas or snapDOM.
//
// The law: direct media activates only when the Surface holds a single `<img>`
// or `<video>` with no sibling elements, no non-whitespace text, and only CSS
// styles on `root` and `media` accepted by the strict allowlist in
// `directMediaStyle.ts`. `<canvas>` is refused because WebGL canvases without
// `preserveDrawingBuffer` clear after compositing and read back blank, and the
// DOM offers no side-effect-free way to inspect a canvas's context type.
// Direct media runs only where nothing else can capture the content: an `<img>`
// when no capture engine is available (`!captureAvailable()`), and a `<video>`
// when the installed engine is not native or the browser lacks `moveBefore`.
// With snapDOM installed, an `<img>` keeps snapDOM; on Chrome with native
// HTML-in-Canvas and `moveBefore`, the native path stays authoritative.
//
// Ownership: `@petepetrash/munari/gpu`; `directMediaSource.ts` (loaded lazily)
// owns capture, CORS probing, sizing, live style tracking, and video frames.

import { captureAvailable, captureEngine } from '@munari/core'
import type { SurfaceRefusalCode } from '../primitives/surface/surfaceStatus'
import type { DirectMediaElement, DirectMediaKind } from './directMediaCandidate'
import { isDirectMediaStyleAllowed } from './directMediaStyle'

export type { DirectMediaElement, DirectMediaKind }

export type DirectMediaInspection =
  | { readonly eligible: true; readonly kind: DirectMediaKind; readonly element: DirectMediaElement }
  | { readonly eligible: false; readonly refusal: SurfaceRefusalCode | null }

const NOT_ELIGIBLE: DirectMediaInspection = { eligible: false, refusal: null }

function mediaKindOf(el: Element): DirectMediaKind | null {
  if (el instanceof HTMLImageElement) return 'img'
  if (el instanceof HTMLVideoElement) return 'video'
  return null
}

/** Returns a typed refusal for a video the direct path cannot capture cleanly. */
export function directMediaVideoRefusal(video: HTMLVideoElement): SurfaceRefusalCode | null {
  if (video.controls) return 'video-controls'
  if (video.mediaKeys) return 'video-encrypted'
  if (video.error) return 'video-source-unavailable'
  for (let i = 0; i < video.textTracks.length; i += 1) {
    if (video.textTracks[i]?.mode === 'showing') return 'video-captions'
  }
  return null
}

/**
 * Checks whether `root` contains a single plain `<img>` or `<video>` eligible
 * for direct capture.
 */
export function inspectDirectMedia(root: HTMLElement | null): DirectMediaInspection {
  if (!root || root.children.length !== 1) return NOT_ELIGIBLE
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim().length > 0) {
      return NOT_ELIGIBLE
    }
  }
  const child = root.firstElementChild
  if (!child) return NOT_ELIGIBLE
  const kind = mediaKindOf(child)
  if (!kind) return NOT_ELIGIBLE
  // SAFETY: `mediaKindOf` narrowed `child` to `HTMLImageElement | HTMLVideoElement`.
  const element = child as DirectMediaElement
  if (element instanceof HTMLVideoElement) {
    const refusal = directMediaVideoRefusal(element)
    if (refusal) return { eligible: false, refusal }
  }
  if (!isDirectMediaStyleAllowed(root, element)) return NOT_ELIGIBLE
  return { eligible: true, kind, element }
}

/** Whether the installed capture engine allows `kind` on `root` to use direct media. */
export function canUseDirectMediaKind(root: HTMLElement, kind: DirectMediaKind): boolean {
  if (!captureAvailable()) return true
  return kind === 'video' && (!captureEngine().native || !('moveBefore' in root))
}
