// Capture hover — keeps content's hover while it moves between the page and its
// parked host, where the browser's own `:hover` is lost.
//
// Ownership: `SurfaceCanvas.tsx` calls these around each move. `gpuPointerGate.ts`
// keeps the hover of content that is already parked.

import { bridgeHover, clearPointerState, lastPointerPlace, seedActiveFromPage, seedHoverFromPage } from '@munari/core'

export function enterCaptureHover(liveNode: HTMLElement): void {
  seedHoverFromPage(liveNode)
  seedActiveFromPage(liveNode)
}

export function clearCaptureHover(liveNode: HTMLElement): void {
  clearPointerState(liveNode)
}

export function leaveCaptureToPage(
  liveNode: HTMLElement,
  pageNode: HTMLElement,
  reparentToPage: () => void,
): void {
  clearPointerState(liveNode)
  reparentToPage()
  const place = lastPointerPlace()
  if (place && place.sample.buttons === 0) bridgeHover(pageNode, place.x, place.y)
}
