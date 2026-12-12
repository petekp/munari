// The crystal's follower — the lagging mass that trails the pointer and
// decides how the solid is thrown (`frameOf` in `crystalLaw.ts` reads it).
//
// The law: the follower takes any frame step and integrates it in substeps
// short enough for semi-implicit Euler to stay stable, so its motion does
// not depend on the frame rate.
//
// The fault: the scene capped the frame step at 1/30 s instead (decisions.md
// #87), which ran the follower slow below 30 frames a second. Without the
// cap, one 100 ms step (decisions.md #114) would throw the mass off the
// screen: the tuned follower diverges past a 23 ms step (2026-12-11).
//
// Ownership: the follower's state and step. Its gains are `crystalTuning.ts`;
// `crystalMaterial.tsx` steps it once a frame.

import type { CrystalTuning } from './crystalTuning'

/** The tip, plus the lagging mass that decides how the body is thrown. */
export interface CrystalPose {
  tipX: number
  tipY: number
  /** The mass, px. A spring-damper follower of the tip. */
  bodyX: number
  bodyY: number
  /** Its velocity, px/s. */
  vx: number
  vy: number
}

export function makePose(x = 0, y = 0): CrystalPose {
  return { tipX: x, tipY: y, bodyX: x, bodyY: y, vx: 0, vy: 0 }
}

/**
 * The longest step the follower integrates in one go. Semi-implicit Euler with
 * damping `c` needs c·h < 2: the tuned follower (k 1700, c 86) diverges past
 * h = 23 ms, which a 30 fps frame already exceeds. At this step the panel's
 * stiffest setting (k 3000, c 140) sits at c·h = 0.58.
 */
const MAX_FOLLOW_STEP_S = 1 / 240

/** Steps the follower by `dt` seconds, semi-implicit Euler in substeps. */
export function stepCrystal(
  pose: CrystalPose,
  tipX: number,
  tipY: number,
  dt: number,
  t: CrystalTuning,
): void {
  pose.tipX = tipX
  pose.tipY = tipY
  const substeps = Math.max(1, Math.ceil(dt / MAX_FOLLOW_STEP_S))
  const h = dt / substeps
  for (let i = 0; i < substeps; i++) {
    const ax = t.followK * (tipX - pose.bodyX) - t.followD * pose.vx
    const ay = t.followK * (tipY - pose.bodyY) - t.followD * pose.vy
    pose.vx += ax * h
    pose.vy += ay * h
    pose.bodyX += pose.vx * h
    pose.bodyY += pose.vy * h
  }
}
