// Flight's edge scroll law — how fast the board scrolls under a held card near its edge.
//
// A card carried toward the top or bottom of the board scrolls it, at a speed
// that grows as the hand nears the edge and ramps in over the first 400 ms in
// the zone, so a pickup near the edge does not lurch the page. Without it a
// card could not be carried past the screen: on a phone, where the columns
// stack, a drag from Queue toward Today stopped at the bottom edge
// (2026-12-16).
//
// The numbers are Pragmatic drag and drop's defaults
// (packages/auto-scroll/src/shared/configuration.ts): the zone is a quarter
// of the scroller's height, at most 180 px, full speed is reached halfway into
// it, the standard top speed is 900 px/s, and time dampening lasts 400 ms. The
// quadratic ease is react-beautiful-dnd's (fluid-scroller/config.js).

/** The zone's depth as a share of the scroller's height. */
export const EDGE_ZONE_FRACTION = 0.25
/** The zone's depth at most, in CSS px. */
export const EDGE_ZONE_MAX_PX = 180
/** How far into the zone, as a share of its depth, full speed begins. */
export const EDGE_FULL_SPEED_AT = 0.5
/** px/s at full speed. */
export const EDGE_SCROLL_MAX_PX_S = 900
/** ms over which the speed ramps in after the hand enters the zone. */
export const EDGE_RAMP_MS = 400

const ease = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t
}

/**
 * The scroll velocity, in px/s, for a hand at `y` in a scroller spanning `top`
 * to `bottom` on screen: negative scrolls up, positive down, 0 outside both
 * zones. A hand past the edge counts as on it.
 */
export function edgeScrollSpeed(y: number, top: number, bottom: number): number {
  const zone = Math.min(EDGE_ZONE_FRACTION * (bottom - top), EDGE_ZONE_MAX_PX)
  if (zone <= 0) return 0
  const fromTop = y - top
  const fromBottom = bottom - y
  const up = fromTop < fromBottom
  const distance = up ? fromTop : fromBottom
  if (distance >= zone) return 0
  const speed = EDGE_SCROLL_MAX_PX_S * ease((zone - distance) / (zone * EDGE_FULL_SPEED_AT))
  return up ? -speed : speed
}

/** The share of `edgeScrollSpeed` that applies `ms` after the hand entered the zone. */
export function edgeScrollRamp(ms: number): number {
  return ease(ms / EDGE_RAMP_MS)
}
