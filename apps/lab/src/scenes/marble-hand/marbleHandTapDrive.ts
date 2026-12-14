// The marble hand's tap drive — the drum and pinch gestures, stepped once a
// frame into the five joint springs the hand's shader bends.
import { TAP_FADE_IN_MS, TAP_FADE_OUT_MS } from './marbleHandPose'
import {
  MARBLE_HAND_TAP_ALL_FLAT_CYCLE,
  MARBLE_HAND_TAP_PHASE,
  marbleHandTapEnvelope,
  stepMarbleHandSpring,
  type MarbleHandSpring,
} from './marbleHandTapLaw'
import type { MarbleHandTapUniforms } from './marbleHandTapNodes'
import type { MarbleHandTuning } from './marbleHandTuning'

export interface MarbleHandTapState {
  clockMs: number
  /** The drum clock reading at which a roll that has begun to wind down ends, or null. */
  finishAtMs: number | null
  gain: number
  springs: MarbleHandSpring[]
}

// uTapBend order (marbleHandTapLaw MARBLE_HAND_HINGES): drum fingers
// first, then index, then thumb.
const PINCH_INDEX_FINGER = MARBLE_HAND_TAP_PHASE.length

/** Which gestures may animate this frame, from one place, so the drum and
 *  the pinch cannot disagree about what "at rest" means. */
export function marbleHandGestures(
  tuning: MarbleHandTuning,
  motion: boolean,
  pressed: boolean,
  pointer: { pinching: boolean },
  idleFor: number,
) {
  const drumArmed = tuning.tapEnabled && motion && !pressed
  return {
    drumming: drumArmed && idleFor >= tuning.tapIdleDelayMs,
    pinching: tuning.pinchEnabled && motion && pointer.pinching,
    /** How long until the drum starts if the pointer stays still, or null. */
    drumDueInMs: drumArmed ? Math.max(0, tuning.tapIdleDelayMs - idleFor) : null,
  }
}

/**
 * Whether the drum may keep going. While the scene's ambient motion is open
 * it may. Once it begins to slow, a roll in progress plays to the moment every
 * finger is flat and then stops there, so the hand comes to rest on the page
 * rather than frozen mid-lift. `wanted` is the gesture's own condition.
 */
export function marbleHandDrumRuns(
  state: MarbleHandTapState,
  tuning: MarbleHandTuning,
  wanted: boolean,
  ambientOpen: boolean,
): boolean {
  if (!wanted || ambientOpen || state.gain === 0) {
    state.finishAtMs = null
    return wanted && ambientOpen
  }
  const flat = MARBLE_HAND_TAP_ALL_FLAT_CYCLE
  const cycle = state.clockMs / tuning.tapPeriodMs
  state.finishAtMs ??= (Math.floor(cycle - flat) + 1 + flat) * tuning.tapPeriodMs
  if (state.clockMs < state.finishAtMs) return true
  state.finishAtMs = null
  state.gain = 0
  state.clockMs = 0
  return false
}

// A joint within 1e-4 rad of its target and slower than 1e-3 rad/s has
// finished its overshoot. A joint returning to 0 lands on the floor that
// stepMarbleHandSpring clamps it to, so it rests at exactly 0.
const BEND_REST_RAD = 1e-4
const SPRING_REST_RAD_PER_S = 1e-3

/**
 * Advances the drum and pinch targets and writes all five bend angles.
 * The drum clock only runs while the tap is audible, so a fresh idle
 * always starts on the first finger's rest rather than wherever a
 * free-running clock happened to be. Every joint reaches its target
 * through a slightly underdamped spring: the overshoot-and-settle is
 * what separates flesh arriving from a servo stopping. Returns true once the
 * drum is silent and every joint rests on its target.
 */
export function driveMarbleHandTap(
  state: MarbleHandTapState,
  tap: MarbleHandTapUniforms,
  tuning: MarbleHandTuning,
  stepMs: number,
  drumming: boolean,
  pinching: boolean,
): boolean {
  state.gain = drumming
    ? Math.min(1, state.gain + stepMs / TAP_FADE_IN_MS)
    : Math.max(0, state.gain - stepMs / TAP_FADE_OUT_MS)
  state.clockMs = state.gain > 0 ? state.clockMs + stepMs : 0
  const cycle = state.clockMs / tuning.tapPeriodMs
  const bend = tap.uTapBend.value
  let resting = !drumming && state.gain === 0
  for (let finger = 0; finger < bend.length; finger++) {
    let target = 0
    if (finger < MARBLE_HAND_TAP_PHASE.length) {
      target = tuning.tapLiftRad * state.gain
        * marbleHandTapEnvelope(cycle + MARBLE_HAND_TAP_PHASE[finger])
    } else if (pinching) {
      target = finger === PINCH_INDEX_FINGER ? tuning.pinchIndexRad : tuning.pinchThumbRad
    }
    const spring = state.springs[finger]
    stepMarbleHandSpring(spring, target, stepMs)
    bend[finger] = spring.bend
    const atTarget = target === 0 ? spring.bend === 0 : Math.abs(target - spring.bend) <= BEND_REST_RAD
    if (!atTarget || Math.abs(spring.velocity) > SPRING_REST_RAD_PER_S) resting = false
  }
  return resting
}
