// Patchbay cord springs — the sag and sway a plugged cord settles with.
//
// The law: each spring integrates semi-implicit Euler in steps no longer than
// CORD_MAX_STEP_S, so a 100 ms canvas frame step (decisions.md #114) moves a
// cord as a run of shorter frames would (decisions.md #87).
//
// The fault: the springs took the whole frame step at once. At 0.1 s a pluck
// of the third cord sent its sag to -7.75 px, then +3.9 px, flipping sign
// every frame for about 2.5 s instead of swinging through once (re-review of
// the frame-step change, 2026-12-12).
//
// Ownership: FrontierPatchbay moves the plugs and adds plucks; this module
// only advances the springs.

/** Long enough that a 120 Hz frame is one step. */
export const CORD_MAX_STEP_S = 1 / 120

const SAG = { stiffness: 125, damping: 12.5 } as const
const SWAY = { stiffness: 105, damping: 11.5 } as const

export interface CordSprings {
  sagOffset: number
  sagVel: number
  swayOffset: number
  swayVel: number
}

/** Advances both springs by `dt` seconds. */
export function stepCordSprings(p: CordSprings, dt: number): void {
  for (let left = dt; left > 0; left -= CORD_MAX_STEP_S) {
    const h = Math.min(left, CORD_MAX_STEP_S)
    p.sagVel += (-SAG.stiffness * p.sagOffset - SAG.damping * p.sagVel) * h
    p.sagOffset += p.sagVel * h
    p.swayVel += (-SWAY.stiffness * p.swayOffset - SWAY.damping * p.swayVel) * h
    p.swayOffset += p.swayVel * h
  }
}
