// Direct media candidate check — tiny structural and engine gate kept in the
// deferred `gpuEngine` chunk so pages without eligible media never download
// `directMediaStyle.ts`, `directMediaDetect.ts`, `directMediaSource.ts`, or
// `surfaceDirectMedia.ts`.
//
// The law: check the capture engine FIRST. Native HTML-in-canvas with
// `moveBefore` and snapDOM `<img>` cards exit immediately without walking text
// siblings, touching `getComputedStyle`, or starting the lazy import.
//
// Ownership: `@petepetrash/munari/gpu`; `directMediaDetect.ts` adds the full
// video and style allowlist once the lazy chunk loads.

import { captureAvailable, captureEngine } from '@munari/core'

export type DirectMediaElement = HTMLImageElement | HTMLVideoElement
export type DirectMediaKind = 'img' | 'video'

export interface DirectMediaCandidate {
  readonly kind: DirectMediaKind
  readonly element: DirectMediaElement
}

function mediaKindOf(el: Element): DirectMediaKind | null {
  if (el instanceof HTMLImageElement) return 'img'
  if (el instanceof HTMLVideoElement) return 'video'
  return null
}

/**
 * Returns the candidate single `<img>` or `<video>` when the installed capture
 * engine cannot handle it, or `null` immediately without reading styles.
 */
export function directMediaCandidate(root: HTMLElement | null): DirectMediaCandidate | null {
  if (!root) return null
  const hasCapture = captureAvailable()
  if (hasCapture && captureEngine().native && 'moveBefore' in root) return null
  if (root.children.length !== 1) return null
  const child = root.firstElementChild
  if (!child) return null
  const kind = mediaKindOf(child)
  if (!kind) return null
  if (hasCapture && kind === 'img') return null
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim().length > 0) return null
  }
  // SAFETY: `mediaKindOf` narrowed `child` to `HTMLImageElement | HTMLVideoElement`.
  return { kind, element: child as DirectMediaElement }
}
