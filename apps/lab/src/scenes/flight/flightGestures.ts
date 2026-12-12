// Flight gestures — trusted pointer input for an airborne card.
// Read at window capture so canvas routing cannot hide moves or releases.
// A re-grabbed card stayed held after release when the document router
// consumed the events first (2026-09-05). This module owns the gesture;
// CanvasPointerGate owns forwarding to the captured content.

import type { Vec3 } from './flightMath'
import { tossSpin, type Plate } from './flightPhysicsLaw'

/** A press on a resting card that becomes a float if it ends as a tap. */
export type PendingTap = { id: string; x: number; y: number }

/** A resting card dragged across the board by the pointer. */
export interface Carry {
  id: string
  tapArmed: boolean
  x: number
  y: number
  tx: number
  ty: number
  el: HTMLElement | null
}

/** The slice of `Flight` the window gesture actually touches. */
export interface GestureFlight {
  id: string
  mode: 'held' | 'float' | 'home' | 'crumple'
  px: number
  py: number
  downAt: number
  downX: number
  downY: number
  floated: boolean
  /** The ✕ is still pressed: the forming ball is in the hand. */
  crumpleHeld: boolean
  /**
   * The hand has thrown it. Set at release, never cleared: the driver's
   * rise steer is for the never-held keyboard delete only — a released
   * ball is ballistic from the instant the hand opens, even mid-rise
   * (the rise spring's damping was measured eating a 9148 px/s flick
   * down to a ~450 px drift).
   */
  tossed: boolean
  /** The wad's tumble — written here at release, read by the driver. */
  spin: Vec3
  anchor: Vec3
  anchorScroll: number
  hold: Vec3
  handVel: Vec3
  plate: Pick<Plate, 'p' | 'v' | 'q'>
}

export interface GestureDeps<Col> {
  flight: { current: GestureFlight | null }
  dropTarget: (x: number, y: number, id: string) => { col: Col; index: number } | null
  moveTo: (col: Col, index: number, id: string) => void
  snapshot: () => void
  scrollTop: () => number
  /**
   * Carry a freshly captured float anchor up to the lift plane, screen
   * position preserved (`mapping/camera.ts`'s `carryToPlane` with the lab's
   * camera). A tap releases mid-rise, and an anchor left below the lift
   * plane hangs the card where its pinned texture is minified forever.
   */
  toLiftPlane: (a: Vec3) => void
  onFloat?: () => void
  cancelTapIntent?: () => void
}

export const FLIGHT_TAP_DISTANCE = 6

export function isFlightTap(distance: number, elapsedMs: number): boolean {
  return distance < FLIGHT_TAP_DISTANCE && elapsedMs < 320
}

export function floatFlight(flight: GestureFlight, toLiftPlane: (anchor: Vec3) => void, scrollTop: number): void {
  flight.floated = true
  flight.mode = 'float'
  // Hold the anchor at the contact's screen position as the card finishes
  // climbing to the plane its texture is sized for.
  flight.anchor.copy(flight.hold).applyQuaternion(flight.plate.q).add(flight.plate.p)
  toLiftPlane(flight.anchor)
  flight.anchorScroll = scrollTop
}

/**
 * Attach the flight gesture to `window`; returns the detach.
 *
 * Every pointer handler begins with an `isTrusted` check, and it is the whole
 * reason this file exists. The surface protocol dispatches synthetic pointer
 * events into a card's parked subtree — hover retold at PARKED-LOCAL
 * coordinates (the host is fixed at page (0,0), so "local" IS "near the
 * screen's top-left corner"), and on exit a multi-frame departure burst at
 * (−16, −16) (`AWAY_MARGIN_PX`). Those events bubble to window
 * BY DESIGN — Radix listens for them on document — and a drag that mistakes
 * them for the hand flies the card hard toward the top-left of the screen.
 * When the burst is the last thing to fire (cross the card's edge, then hold
 * the mouse still), the relayed coordinates are never corrected and the card
 * STAYS there. Measured: one short drag put 32 relayed moves on window.
 *
 * The user's hand is the only pointer with `isTrusted: true`; everything the
 * library retells is constructed, and constructed events cannot lie about it.
 */
export function attachFlightGestures<Col>({
  flight,
  dropTarget,
  moveTo,
  snapshot,
  scrollTop,
  toLiftPlane,
  onFloat,
  cancelTapIntent,
}: GestureDeps<Col>): () => void {
  const onMove = (e: PointerEvent) => {
    if (!e.isTrusted) return
    const f = flight.current
    if (!f) return
    f.px = e.clientX
    f.py = e.clientY
    if (f.mode !== 'held') return

    const t = dropTarget(e.clientX, e.clientY, f.id)
    if (t) {
      snapshot()
      moveTo(t.col, t.index, f.id)
    }
  }

  const onUp = (e: PointerEvent) => {
    if (!e.isTrusted) return
    const f = flight.current
    if (!f) return

    if (f.mode === 'crumple') {
      // The hand opens; the ball leaves it. NOT a mode change — the crumple
      // owns the flight until the wad exits the viewport — just the same
      // velocity handoff a throw home gets, plus the spin a thrown ball
      // picks up from its own speed (topspin, axis ⊥ throw). A plain click
      // arrives here too, with ~zero velocity: the "auto-fall" is nothing
      // but the degenerate toss, so it is not a code path. Zero speed also
      // means zero lawful topspin, and a wad falling without any rotation
      // reads as a sprite — that one case rolls a lazy random tumble.
      if (!f.crumpleHeld) return
      f.crumpleHeld = false
      f.tossed = true
      f.plate.v.add(f.handVel)
      tossSpin(f.plate.v.x, f.plate.v.y, f.spin)
      f.spin.z += (Math.random() - 0.5) * 3
      if (f.spin.length() < 0.6) {
        f.spin.set(
          (Math.random() - 0.5) * 2.0,
          (Math.random() - 0.5) * 2.0,
          (Math.random() - 0.5) * 5.0,
        )
      }
      return
    }

    if (f.mode !== 'held') return

    // A tap is a gesture, a drag is a different gesture, and the only thing
    // that separates them is that a tap did not go anywhere. 6 px is the
    // usual slop for "the hand did not mean to move"; 320 ms is long enough
    // that a slow, deliberate pick-up still counts.
    const moved = Math.hypot(f.px - f.downX, f.py - f.downY)
    const tap = isFlightTap(moved, performance.now() - f.downAt)
    if (tap && !f.floated) {
      floatFlight(f, toLiftPlane, scrollTop())
      onFloat?.()
      return
    }

    f.mode = 'home'
    // Hand the swing over as real velocity. It is already world px/s on
    // the plane the card was flying at, because that is what the damper
    // needed it to be — so there is no conversion to get wrong and no
    // screen-y-is-down sign to flip.
    f.plate.v.add(f.handVel)
  }

  // Escape always puts it back. A floating card is a modeless state and
  // modeless states need an exit that does not require aim. (Keyboard is not
  // guarded: the library relays no keyboard — typing through a surface is
  // real focus and real keys.) The one exception is a card
  // mid-crumple: "put it back" needs a back, and the board is about to
  // forget the slot — a delete is irreversible from the moment the crush
  // begins, by every input.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    const f = flight.current
    if (!f || f.mode === 'home' || f.mode === 'crumple') return
    f.mode = 'home'
  }

  const cancelTap = (event: Event) => {
    if (event.isTrusted) cancelTapIntent?.()
  }
  window.addEventListener('pointerdown', cancelTap, true)
  window.addEventListener('pointercancel', cancelTap, true)
  window.addEventListener('keydown', cancelTap, true)
  window.addEventListener('wheel', cancelTap, true)
  window.addEventListener('blur', cancelTap)
  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onUp, true)
  window.addEventListener('keydown', onKey)
  return () => {
    window.removeEventListener('pointerdown', cancelTap, true)
    window.removeEventListener('pointercancel', cancelTap, true)
    window.removeEventListener('keydown', cancelTap, true)
    window.removeEventListener('wheel', cancelTap, true)
    window.removeEventListener('blur', cancelTap)
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onUp, true)
    window.removeEventListener('keydown', onKey)
  }
}
