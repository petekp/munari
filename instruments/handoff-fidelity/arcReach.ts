// Arc reach — how far past an ideal rounded corner Chrome's antialiasing paints.
//
// The law: a device pixel whose square lies wholly outside a corner's ink
// should show no ink, and one wholly inside should show full ink. Ink found
// on such a pixel was put there by the renderer's antialiasing filter, and
// its distance from the arc is how far the filter reaches. gate:handoff-
// fidelity widens its corner ramp by the largest reach this measures
// (decisions.md #92), because scene/controls at device scale 2 differed by
// one shade on a pixel 0.03 device px outside its 28 px arc (2026-12-06).
//
// arcReach.mjs draws the shapes in Chrome and reads the pixels; this module
// only measures them. Corners are circles, as in every gate case.

/** A rounded box in CSS px, black ink on white: filled, or a ring of `ring` CSS px whose outer edge is the box. */
export interface ArcShape {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly radius: number
  readonly ring: number
}

export interface ArcReachResult {
  /** Device px past the ink's edge that ink was found. */
  readonly outward: number
  /** Device px inside the ink's edge that missing ink was found. */
  readonly inward: number
  /** Corner pixels examined. */
  readonly pixels: number
}

/**
 * Measure the reach on an image of the shapes: `value(x, y)` is a device
 * pixel's level, 255 white and 0 black. Only pixels wholly inside a corner's
 * quadrant are examined, so a straight edge never counts.
 */
export function arcReach(value: (x: number, y: number) => number, shapes: readonly ArcShape[], scale: number): ArcReachResult {
  let outward = 0
  let inward = 0
  let pixels = 0
  for (const shape of shapes) {
    const radius = shape.radius * scale
    const inner = shape.ring > 0 ? (shape.radius - shape.ring) * scale : -Infinity
    for (const [onRight, onBottom] of [[false, false], [true, false], [true, true], [false, true]] as const) {
      const cx = (onRight ? shape.right - shape.radius : shape.left + shape.radius) * scale
      const cy = (onBottom ? shape.bottom - shape.radius : shape.top + shape.radius) * scale
      const x0 = Math.ceil(onRight ? cx : shape.left * scale)
      const x1 = Math.floor(onRight ? shape.right * scale : cx)
      const y0 = Math.ceil(onBottom ? cy : shape.top * scale)
      const y1 = Math.floor(onBottom ? shape.bottom * scale : cy)
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          pixels++
          const near = Math.hypot(Math.max(x - cx, 0, cx - x - 1), Math.max(y - cy, 0, cy - y - 1))
          const far = Math.hypot(Math.max(Math.abs(x - cx), Math.abs(x + 1 - cx)), Math.max(Math.abs(y - cy), Math.abs(y + 1 - cy)))
          const ink = 255 - value(x, y)
          if (near >= radius && ink > 0) outward = Math.max(outward, near - radius)
          if (far <= inner && ink > 0) outward = Math.max(outward, inner - far)
          const full = far <= radius && near >= inner
          if (full && ink < 255) inward = Math.max(inward, Math.min(radius - far, near - inner))
        }
      }
    }
  }
  return { outward, inward, pixels }
}
