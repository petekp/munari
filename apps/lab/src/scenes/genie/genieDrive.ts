// The genie drive — the law of TIME for the minimize.
//
// genieLaw owns shape (where a sheet point sits for a given t); this
// file owns how t moves. Three owners, three regimes:
//
//   clock  an untouched flight: eased time, exactly as 2001 shipped it.
//   grab   a hand on the titlebar: t is wherever the hand says, with a
//          velocity estimate riding along so a flick is legible.
//   spring after release: a slightly underdamped spring toward the fate
//          the commit rule chose. Underdamped ON PURPOSE — reaching the
//          target wall is the LANDING (a real object stops at the desk,
//          it does not ease asymptotically into it), and the crossing
//          momentum is handed off in `arrivalV` for the settle wobble
//          (genieLaw's genieSettle) to consume. Spring until contact,
//          wobble after contact.
//
// Everything is pure and analytic. The spring advances by the exact
// closed-form solution, not Euler steps, so frame rate cannot change
// where the sheet goes — genieDrive.test.ts pins 60fps and 240fps to
// the same trajectory, and pins the perceptual floor: released sheets
// come to rest within 400ms from any reachable state.

export interface DriveParams {
  /** Natural frequency of the release spring, rad/s. */
  omega: number
  /** Damping ratio, deliberately just under 1 (see header). */
  zeta: number
  /** Release at or above this t commits to the dock, absent a flick. */
  commitT: number
  /** Release speed (t/s) that overrides position — the flick. */
  commitV: number
  /** Clamp on |v| entering the spring: a wild sample cannot launch it. */
  vMax: number
}

export const DRIVE_DEFAULTS: DriveParams = {
  omega: 28,
  zeta: 0.8,
  commitT: 0.45,
  commitV: 1.2,
  vMax: 6,
}

export interface DriveState {
  t: number
  v: number
}

/** The most of a handoff's wait that a flight's clock counts, in seconds. It
 *  covers a lift whose sheet is built ahead. Counting a whole cold build
 *  would start the sheet visibly away from the copy it replaces. */
const HEAD_START_S = 0.1

/** When the flight's clock started, for a sheet still waiting on its handoff:
 *  at the press, or `HEAD_START_S` ago if that is later. The sheet leaves at
 *  the drive's speed limit, so the wait shows as a quicker start, not a jump. */
export function heldClockStart(start: number | null, elapsed: number): number {
  return Math.max(start ?? elapsed, elapsed - HEAD_START_S)
}

/**
 * Move the presented progress toward the drive within the gesture-entry
 * velocity ceiling. This only matters when a hand
 * has moved while the texture handoff was still hidden: the drive keeps the
 * real pointer target, while presentation catches it over several frames
 * instead of appearing one large step away from the wall.
 */
export function drivePresentationStep(current: number, target: number, dt: number, maxV: number): number {
  const delta = target - current
  const step = Math.min(Math.abs(delta), maxV * dt)
  return current + Math.sign(delta) * step
}

export function easeInOutCubic(p: number): number {
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2
}

// How fast the minimize leaves the desk, as a fraction of linear speed. On a
// cubic ramp, which leaves from rest, scheda had moved 4 px about 410 ms after
// the press, and the press read as a delay. With this it is about 160 ms, of
// which the handoff is 80 (Chrome, M5, 3 presses each, 2026-12-29).
const POUR_IN_START = 0.3
/** The speed the minimize reaches the dock with, which feeds the dock's
 *  landing ring. */
export const POUR_IN_END = 3

/**
 * The minimize's ease: LEAVES MOVING (slope POUR_IN_START) and ARRIVES WITH
 * SPEED (slope POUR_IN_END). The exponent is the one that makes the end slope
 * exact: start + (1 - start) * exponent = end.
 */
export function pourIn(p: number): number {
  const exponent = (POUR_IN_END - POUR_IN_START) / (1 - POUR_IN_START)
  return POUR_IN_START * p + (1 - POUR_IN_START) * Math.pow(p, exponent)
}

/**
 * The restore's ease: leaves the mouth gently (slope 0), ARRIVES WITH
 * SPEED (slope ~0.8 of linear). The arrival velocity is not a flourish
 * — it is what the settle wobble consumes, so an untouched click-restore
 * carries momentum into the landing. Half classic in-out,
 * half p^1.6, which is the cheapest curve with those two slopes.
 */
export function pourOut(p: number): number {
  return 0.5 * easeInOutCubic(p) + 0.5 * Math.pow(p, 1.6)
}

/**
 * The fate of a released sheet. A strong flick decides regardless of
 * position; a gentle release falls to the side of `commitT` it was on.
 * v is t/s: positive is toward the dock.
 */
export function driveCommit(t: number, v: number, p: DriveParams): 0 | 1 {
  if (Math.abs(v) >= p.commitV) return v > 0 ? 1 : 0
  return t >= p.commitT ? 1 : 0
}

/** One integration step, and what the caller does with it. */
export interface DriveStep {
  t: number
  v: number
  /** Speed at the wall, reported once, on the frame that lands. */
  arrivalV: number
  done: boolean
}

/**
 * One analytic step of the release spring toward `target` (a wall of
 * the t-domain). Contact with the target wall ends the flight: t snaps
 * to the target, the crossing speed is reported ONCE in `arrivalV`,
 * and `done` is set. Absent contact, `done` fires when both position
 * and velocity are beneath perception (and t snaps then too — the swap
 * frame reads t, and identity is only exact at the walls).
 */
export function driveSpringStep(
  s: DriveState,
  target: 0 | 1,
  dt: number,
  p: DriveParams,
): DriveStep {
  const x0 = s.t - target
  const zw = p.zeta * p.omega
  const wd = p.omega * Math.sqrt(1 - p.zeta * p.zeta)
  const A = x0
  // Clamp the gesture once on entry. Clamping the spring's own velocity
  // here changes its path whenever the display changes its frame rate.
  const B = (s.v + zw * x0) / wd
  const decay = Math.exp(-zw * dt)
  const cos = Math.cos(wd * dt)
  const sin = Math.sin(wd * dt)
  const x = decay * (A * cos + B * sin)
  const v = decay * ((B * wd - zw * A) * cos - (A * wd + zw * B) * sin)
  let t = x + target

  // Contact with the target wall: the landing.
  if ((target === 0 && t <= 0) || (target === 1 && t >= 1)) {
    return { t: target, v: 0, arrivalV: Math.abs(v), done: true }
  }
  // The far wall (only reachable by a flick against the chosen fate):
  // stop dead there, keep springing. No handoff — nothing landed.
  if (t < 0) return { t: 0, v: 0, arrivalV: 0, done: false }
  if (t > 1) return { t: 1, v: 0, arrivalV: 0, done: false }

  if (Math.abs(x) < 0.002 && Math.abs(v) < 0.02) {
    return { t: target, v: 0, arrivalV: 0, done: true }
  }
  return { t, v, arrivalV: 0, done: false }
}

/**
 * A hidden grab target must first meet the visible sheet. Preserve its release
 * velocity during that catch-up, then draw the spring's exact analytic path.
 * Capping an already aligned spring delays the visible endpoint past its raw
 * landing, hiding the sheet early or starting its rest wobble away from home.
 */
export function driveSpringPresentationStep(
  state: DriveState,
  visibleT: number,
  target: 0 | 1,
  dt: number,
  params: DriveParams,
) {
  if (visibleT !== state.t) {
    return {
      ...state,
      visibleT: drivePresentationStep(visibleT, state.t, dt, params.vMax),
      arrivalV: 0,
      done: false,
    }
  }
  const next = driveSpringStep(state, target, dt, params)
  return { ...next, visibleT: next.t }
}

// The velocity estimate's memory. Short enough that five frames of a
// steady drag read as that drag's speed (pinned in the tests), long
// enough that one jittery pointer sample cannot fake a flick.
const GRAB_V_TAU = 0.035

/**
 * One grabbed step: the sheet is wherever the hand says (clamped to the
 * drain), and the velocity estimate is an exponential moving average of
 * the hand's own speed — that estimate is what the commit rule reads at
 * release, so a flick mid-gesture survives the final settled samples.
 */
export function driveGrabStep(s: DriveState, targetT: number, dt: number): DriveState {
  const t = Math.max(0, Math.min(1, targetT))
  // alpha / dt, which tends to 1 / GRAB_V_TAU as dt tends to 0, so a step
  // of no time still carries the hand's travel.
  const gain = dt > 0 ? -Math.expm1(-dt / GRAB_V_TAU) / dt : 1 / GRAB_V_TAU
  return { t, v: s.v + gain * (t - s.t - s.v * dt) }
}

/**
 * The state a released grab commits from: one last grab step, from the
 * drive's last step to the release. The frame loop steps the grab only once
 * a frame, so a release that read the drive as it stood lost the hand's
 * travel since that frame. A fast flick up from a dock tile, pressed, pulled
 * and released inside one frame, committed back to the dock, 3 of 3
 * (2026-12-17).
 */
export function driveReleaseState(d: DriveBox, releaseAt: number): DriveState {
  return driveGrabStep(d, d.grabT, Math.max(0, (releaseAt - d.grabAt) / 1000))
}

// ── the drive box: who owns t right now, shared by refs ─────────────────
//
// clock   an untouched flight, eased time
// grab    a hand: t is wherever the hand says (driveGrabStep)
// spring  after release: analytic spring to the committed wall
// settle  after a landing at rest: the wobble consuming arrival momentum

export interface DriveBox {
  mode: 'clock' | 'grab' | 'spring' | 'settle'
  t: number
  v: number
  /** Progress actually drawn. It only differs from t while catching up
   *  after a hand moved during the hidden texture handoff. */
  visibleT: number
  grabT: number
  /** When t and v last took the hand's position, in event-clock ms. */
  grabAt: number
  target: 0 | 1
  clockStart: number | null
  settleTau: number
  settleV: number
}

export const restingDrive = (): DriveBox => ({
  mode: 'clock',
  t: 0,
  v: 0,
  visibleT: 0,
  grabT: 0,
  grabAt: 0,
  target: 1,
  clockStart: null,
  settleTau: 0,
  settleV: 0,
})
