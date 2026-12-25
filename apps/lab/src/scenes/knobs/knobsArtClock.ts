// The art's clock — its drift phase and its life, the two numbers every
// renderer of the picture reads each frame.
//
// Drift used to be elapsed seconds × speed, so a turn of the speed dial
// moved where the picture stood, not only how fast it turned (2026-12-15).
// KnobsArt advances both; the 3D scene only reads them.

import type { KnobsValues } from './knobsLaw'

/** The art's clock and its life, a live bag like `knobsValues`: KnobsArt
 *  advances `drift` each rAF (`advanceDrift`), and fades `lit` between 1
 *  (the picture glows) and 0 (power is off and the picture has died
 *  dark). The 3D scene reads both — the glints orbit in the art's exact
 *  phase, and every light the picture casts scales by `lit`, so killing
 *  the artwork kills the room. */
export const artClock = { drift: 0, lit: 1 }

/** Every input `generateArt` reads, as one key: a renderer of the picture
 *  redraws when it changes. */
export function artPictureKey(values: KnobsValues, drift: number): string {
  return `${drift}|${values.hue}|${values.palette}|${values.chroma}|${values.layers}|${values.complexity}|${values.spread}|${values.mirror}`
}

/**
 * The art's drift after `dtSeconds` more of the rest clock at `rate`.
 *
 * Drift is time already scaled by the speed dial, so the dial sets how
 * fast the picture turns from here on and never where it stands now.
 * Rotation used to be elapsed seconds × speed, so one detent of speed a
 * minute in swung every layer by up to 1.5 rad at once (2026-12-15). The
 * power switch stops it.
 */
export function advanceDrift(
  drift: number,
  dtSeconds: number,
  rate: number,
  values: Pick<KnobsValues, 'speed' | 'power'>,
): number {
  if (!values.power) return drift
  return drift + dtSeconds * rate * Math.min(Math.max(values.speed, 0), 2)
}

/** How fast the picture dies and relights: seconds to close 63% of the
 *  gap. Slow enough to read as phosphor dying, fast enough to feel
 *  wired to the switch. */
export const POWER_FADE_TAU = 0.35

/** One frame of the power fade: pure — same (lit, target, dt) always
 *  lands the same place, and any frame rate walks the same curve. */
export function stepFade(lit: number, target: number, dt: number): number {
  return target + (lit - target) * Math.exp(-Math.max(dt, 0) / POWER_FADE_TAU)
}
