// Overscan — how far past the viewport a `/gpu` SurfaceCanvas draws, and how
// far past it its Surfaces stay resident.
//
// The law: the canvas draws `overscan` px past each viewport edge. A Surface
// wakes within `wake = max(2 × overscan, 640)` px of the viewport and sleeps
// only past `keep = wake + max(overscan, 320)` px, so wake < keep and both
// exceed the drawn band (decisions.md #86). `residentAhead.ts` can keep one
// awake past that. A `0×0` box counts as near: an
// unlaid-out Surface in a hidden container stays resident.
//
// Ownership: the numbers and the viewport test. `proximity.ts` watches with
// them once the engine loads; `host.ts` answers with them before it does.

/** Default `overscan` of the `/gpu` SurfaceCanvas, in CSS px (decisions.md #86). */
export const DEFAULT_OVERSCAN_PX = 320
const MIN_WAKE_MARGIN_PX = 640
const MIN_KEEP_DEADBAND_PX = 320

export interface ProximityMargins {
  readonly enabled: boolean
  readonly wake: number
  readonly keep: number
}

export function resolveProximityMargins(overscan: number): ProximityMargins {
  if (overscan < 0) return { enabled: false, wake: 0, keep: 0 }
  const wake = Math.max(Math.round(overscan) * 2, MIN_WAKE_MARGIN_PX)
  const keep = wake + Math.max(Math.round(overscan), MIN_KEEP_DEADBAND_PX)
  return { enabled: true, wake, keep }
}

/** How far a page box is from the window, in CSS px. A box with no size counts as in it. */
export function distanceFromWindow(box: DOMRect): number {
  if (box.width === 0 && box.height === 0) return 0
  return Math.max(0, -box.bottom, box.top - window.innerHeight, -box.right, box.left - window.innerWidth)
}

/** Whether a box is past the band, where a Surface asks for no frames even while it is kept awake. */
export function isPastResidencyBand(box: DOMRect, overscan: number): boolean {
  const { enabled, keep } = resolveProximityMargins(overscan)
  return enabled && distanceFromWindow(box) > keep
}

export function isElementNearViewport(el: HTMLElement, margin: number): boolean {
  if (margin < 0 || !('window' in globalThis)) return true
  return distanceFromWindow(el.getBoundingClientRect()) <= margin
}
