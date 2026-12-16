// Flight's crumple — the delete gesture as one clock, one hand and one place.
//
// The ✕ crushes the card on a clock (crumplePhase), the hand holds the forming
// ball until it lets go, and the wad is gone once it has left the viewport.
// A press that drags before the ball is formed, or meets Escape, keeps the
// card, and so does a press the browser cancels at any point. The crush
// starts at the press, so before 2026-12-16 a press that slid off the ✕
// deleted the card anyway, and only Undo brought it back. Undo is what meets
// WCAG 2.5.2 for a delete that has gone ahead; the call-off spares the slip. Everything here is CSS pixels and seconds,
// like flightPhysicsLaw.ts.

import type { Vec3 } from './flightMath'

// Deleting a card is the one gesture that gets to break the "indistinguishable
// from DOM" contract on purpose — the card stops being a document element and
// is removed from the scene. The CRUSH is pure time, so the tests can hold it still: the
// driver advances one clock (crumpleT, seconds) and the morph is a function of
// that clock. The EXIT is deliberately not on the clock at all — it is a
// place. The wad is gone when it has fully left the viewport, and it may not
// fade before that, because the user can see it; a wad that dimmed on a timer
// was measured fading in plain view whenever the fall was slow. Between the
// two sits the HAND: the ✕ is a press, not a click, and while the button is
// down the forming ball is held — tracked by the same spring as a grabbed
// card — so releasing it with speed is a THROW. A plain click is nothing
// special: it is the same release with ~zero velocity, and the wad simply
// drops. Until the wad forms (wadFormed) the delete can be called off: the
// sheet unfolds on its way home. The ✕ moves with the card, so the hand never
// leaves it; dragging past the tap slop is what sliding off a button is, and
// the crush stops there, so a slow slide off cannot run out the clock. The rise remains the HANDOFF window (the page copy hides once a
// color-writing draw proves the scene copy, while the plate springs off the
// page); nothing may overlap it, because the swap's pixel-copy guarantee
// holds only while the sheet is still a flat, untouched card.

/** Seconds: crush begins only after the handoff window has fully passed. */
export const CRUMPLE_RISE_T = 0.18
/** Seconds: the sheet is a wad. Gravity MAY switch on from here — see held. */
export const CRUMPLE_CRUSH_T = 0.62

const sstep = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

export interface CrumplePhase {
  /** 0 → 1 vertex-morph progress. EXACTLY 0 through the whole rise. */
  crush: number
  /** Gravity on? Only once the sheet IS a wad — and never while it is held. */
  falling: boolean
}

/**
 * The crush, as a function of one clock — plus the one thing that can veto
 * gravity: a hand. A held wad never falls (you are holding it), and a
 * released sheet still waits for the crush to finish (a flat card dropping
 * like a stone reads as a glitch). Both suppressions compose: click the ✕
 * and the half-crushed sheet finishes balling up where the hand let it go,
 * and only then starts to drop.
 */
export function crumplePhase(t: number, held = false): CrumplePhase {
  return {
    crush: sstep((t - CRUMPLE_RISE_T) / (CRUMPLE_CRUSH_T - CRUMPLE_RISE_T)),
    falling: !held && t >= CRUMPLE_CRUSH_T,
  }
}

/**
 * Has the wad fully left the viewport? Coordinates are viewport-centred
 * (the lab's world x/y), `r` is the object's bounding radius — the caller
 * inflates it with the shadow's reach and projects everything to screen
 * scale, so this stays a pure rectangle test. Per-axis, because a viewport
 * is a rectangle: outside means outside the left/right band OR the
 * top/bottom band by more than the whole extent.
 */
export function wadOffscreen(
  x: number,
  y: number,
  r: number,
  vw: number,
  vh: number,
): boolean {
  return Math.abs(x) - r > vw / 2 || Math.abs(y) - r > vh / 2
}

/** px/s of throw per rad/s of tumble — how much spin a toss picks up. */
export const TOSS_SPIN_V0 = 220
/** rad/s cap — a wad is paper, not a fastball. */
export const TOSS_SPIN_MAX = 7

/**
 * The tumble a thrown wad leaves the hand with: TOPSPIN — the camera-facing
 * side rolls in the throw direction, the way a ball tossed underhand rolls
 * off the fingers. For throw direction d̂ in the screen plane that axis is
 * ẑ × d̂ (check: ω × r_top = (ẑ×d̂)·rate × Rẑ = rate·R·d̂ — the top surface
 * moves WITH the throw). Rate scales with speed and saturates. A dead drop
 * (speed ≈ 0) gets exactly zero — the caller supplies the lazy random
 * tumble for that case, because randomness has no business in a pure
 * function the tests need to hold still.
 *
 * The caller provides the output vector so the driver can reuse it each frame.
 */
export function tossSpin(vx: number, vy: number, out: Vec3): Vec3 {
  const speed = Math.hypot(vx, vy)
  if (speed < 1e-6) {
    out.set(0, 0, 0)
    return out
  }
  const rate = Math.min(speed / TOSS_SPIN_V0, TOSS_SPIN_MAX)
  out.set((-vy / speed) * rate, (vx / speed) * rate, 0)
  return out
}

/**
 * The shadow's footprint scale while the sheet crushes. The shadow quad is
 * driven from the plate's corners, but a wad no longer spans the plate —
 * shrink the dimensions the corners are computed from, and the shadow
 * contracts with the thing that casts it. 1 at crush 0 (identity — the
 * rise still casts the card's own shadow), 0.16 at full crush (a wad is
 * about a sixth of the sheet).
 */
export function wadShrink(crush: number): number {
  return 1 - 0.84 * crush
}

/**
 * Is the sheet a wad yet? Until it is, the delete can still be called off: a
 * hand that slides off the ✕ before letting go, a cancelled press, or Escape
 * puts the card back. From then on every release throws or drops the wad.
 */
export function wadFormed(t: number): boolean {
  return t >= CRUMPLE_CRUSH_T
}
