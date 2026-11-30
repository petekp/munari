// Overscan — how far past the viewport a `/gpu` SurfaceCanvas draws, and how
// far past it its Surfaces stay resident.
//
// The law: the canvas draws `overscan` px past each viewport edge. A Surface
// wakes within `wake = max(2 × overscan, 640)` px of the viewport and sleeps
// only past `keep = wake + max(overscan, 320)` px, so wake < keep and both
// exceed the drawn band (decisions.md #86). A `0×0` box counts as near: an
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

export function isElementNearViewport(el: HTMLElement, margin: number): boolean {
  if (margin < 0 || !('window' in globalThis)) return true
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return true
  return (
    r.bottom >= -margin &&
    r.top <= window.innerHeight + margin &&
    r.right >= -margin &&
    r.left <= window.innerWidth + margin
  )
}
