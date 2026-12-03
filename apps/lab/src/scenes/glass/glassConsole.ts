// Glass console — the boundary where a person at the devtools console writes
// a named knob onto a live panel's params.

import type { GlassParams } from './glassSdf'

// Every knob the console addresses is a number. The two strings in a panel's
// params (`tint`, `glowColor`) are set through their own colour entries.
export type GlassKnobs = Record<string, number>
export type NumericParams = Omit<GlassParams, 'tint' | 'glowColor'>

/**
 * Write one named knob onto a live object, and report whether it landed.
 *
 * The caller is a person at a console, so the name is untrusted and this is
 * the boundary that checks it. A name the target does not already carry is
 * refused rather than installed — otherwise a typo leaves a dead property on
 * an object the renderer reads every frame, and the console says it worked.
 */
export function pokeKnob(bag: GlassKnobs, key: string, value: number): boolean {
  // `in` walks the REAL object, which also carries the colour strings `tint`
  // and `glowColor`. The second guard is what refuses those, even though the
  // index type says otherwise.
  if (!(key in bag)) return false
  if (!Number.isFinite(bag[key])) return false
  bag[key] = value
  return true
}
