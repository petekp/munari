// Patchbay cord springs — the sag and sway a plugged cord settles with, and
// the plugs' chase toward their jacks that kicks the sag.
//
// The law: the chase and both springs advance together in steps no longer
// than CORD_MAX_STEP_S, so a 100 ms canvas frame step (decisions.md #114)
// moves a cord as a run of shorter frames would (decisions.md #87). The kick a
// chasing plug gives the sag is a rate: each step adds its share of the kick
// one 120 Hz frame adds.
//
// The fault: the springs took the whole frame step at once. At 0.1 s a pluck
// of the third cord sent its sag to -7.75 px, then +3.9 px, flipping sign
// every frame for about 2.5 s instead of swinging through once (re-review of
// the frame-step change, 2026-12-12). The chase's kick stayed once per frame
// after the springs were substepped, so a cord re-patched at 60 Hz sagged
// with half the kick it got at 120 Hz.
//
// Ownership: FrontierPatchbay finds the jacks and adds plucks; this module
// moves the plugs and advances the springs.

/** Long enough that a 120 Hz frame is one step. The chase's kick was tuned on a 120 Hz display, one step per frame. */
export const CORD_MAX_STEP_S = 1 / 120

const SAG = { stiffness: 125, damping: 12.5 } as const
const SWAY = { stiffness: 105, damping: 11.5 } as const

/** How fast a plug closes on its jack, per second (THREE.MathUtils.damp's lambda). */
const CHASE_RATE = 20
/** The sag velocity, in px/s, one step adds per px the two plugs still have to travel, and its cap. */
const KICK_PER_PX = 1.1
const KICK_CAP = 60
/** A plug this close to its jack sits on it. */
const SEATED_PX = 0.35

export interface CordSprings {
  sagOffset: number
  sagVel: number
  swayOffset: number
  swayVel: number
}

export interface CordPlugs extends CordSprings {
  readonly pos0: { x: number; y: number }
  readonly pos1: { x: number; y: number }
}

/**
 * Moves each plug toward its jack at (tx, ty) and advances the springs by
 * `dt` seconds. Returns whether a plug was still away from its jack.
 */
export function stepCordPlugs(p: CordPlugs, tx0: number, ty0: number, tx1: number, ty1: number, dt: number): boolean {
  const gaps = () => [Math.hypot(tx0 - p.pos0.x, ty0 - p.pos0.y), Math.hypot(tx1 - p.pos1.x, ty1 - p.pos1.y)] as const
  const [startGap0, startGap1] = gaps()
  const away = startGap0 > SEATED_PX || startGap1 > SEATED_PX
  for (let left = dt; left > 0; left -= CORD_MAX_STEP_S) {
    const h = Math.min(left, CORD_MAX_STEP_S)
    const [gap0, gap1] = gaps()
    if (gap0 > SEATED_PX || gap1 > SEATED_PX) {
      const keep = Math.exp(-CHASE_RATE * h)
      p.pos0.x = tx0 + (p.pos0.x - tx0) * keep
      p.pos0.y = ty0 + (p.pos0.y - ty0) * keep
      p.pos1.x = tx1 + (p.pos1.x - tx1) * keep
      p.pos1.y = ty1 + (p.pos1.y - ty1) * keep
      p.sagVel += Math.min(KICK_CAP, (gap0 + gap1) * KICK_PER_PX) * (h / CORD_MAX_STEP_S)
    } else {
      p.pos0.x = tx0
      p.pos0.y = ty0
      p.pos1.x = tx1
      p.pos1.y = ty1
    }
    advanceSprings(p, h)
  }
  return away
}

function advanceSprings(p: CordSprings, h: number): void {
  p.sagVel += (-SAG.stiffness * p.sagOffset - SAG.damping * p.sagVel) * h
  p.sagOffset += p.sagVel * h
  p.swayVel += (-SWAY.stiffness * p.swayOffset - SWAY.damping * p.swayVel) * h
  p.swayOffset += p.swayVel * h
}
