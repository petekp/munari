// Flight gestures — trusted pointer input for an airborne card.
// Read at window capture so canvas routing cannot hide moves or releases.
// A re-grabbed card stayed held after release when the document router
// consumed the events first (2026-09-05). This module owns the gesture;
// CanvasPointerGate owns forwarding to the captured content.

import { closestFrom } from '../../lib/dom'
import { TAP_CLICK_WAIT_MS } from './FlightCardBody'
import type { PressSample } from './flightDriver'
import type { Vec3 } from './flightMath'
import { tossSpin, wadFormed } from './flightCrumpleLaw'
import type { Plate } from './flightPhysicsLaw'

/** A press on a resting card that becomes a float if it ends as a tap. */
export type PendingTap = { id: string; x: number; y: number }

/**
 * The column and slot under the hand when it let go. `before` names the card
 * the slot sits above, or null at the column's end, so the drop still lands
 * between the same cards if another card leaves or moves before it applies.
 * `index` places it when `before` has left the column too.
 */
export interface PendingDrop<Col extends string = string> {
  readonly col: Col
  readonly index: number
  readonly before: string | null
}

/** The slice of `Flight` the window gesture actually touches. */
export interface GestureFlight<Col extends string = string> {
  id: string
  mode: 'held' | 'float' | 'home' | 'crumple'
  px: number
  py: number
  downAt: number
  downX: number
  downY: number
  /** The farthest the hand has been from the press point, in CSS px. */
  farthest: number
  floated: boolean
  /** The pointer whose press holds the card; null while no hand holds it. */
  pointerId: number | null
  /**
   * Where the hand let go before the scene held the card, when the board
   * cannot move the slot yet. The hold, or the flight's end without one,
   * applies it.
   */
  pendingDrop: PendingDrop<Col> | null
  /** The ✕ is still pressed: the forming ball is in the hand. */
  crumpleHeld: boolean
  /** Seconds since the ✕ started the crumple; see `wadFormed`. */
  crumpleT: number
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

export interface GestureDeps<Col extends string, F extends GestureFlight<Col>> {
  /** Every airborne card's flight, by card id. */
  flights: ReadonlyMap<string, F>
  /** Where and when each trusted pointer pressed, until it lifts. */
  presses: Map<number, PressSample>
  dropTarget: (x: number, y: number, id: string) => PendingDrop<Col> | null
  /** The slot a released card lands in: where the hand's last velocity carries it. */
  aimTarget: (flight: F) => PendingDrop<Col> | null
  /**
   * The scene holds the card, so the board takes drops. Until it does, the
   * card's slot still holds the page copy, and a move would reorder it.
   */
  sceneHolds: (id: string) => boolean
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
  onFloat?: (flight: F) => void
  cancelTapIntent?: () => void
  /** Ask the canvas for a frame: a settled float has stopped asking for its own. */
  requestFrame: () => void
  /** Holds the hand's pointer capture. It must never enter the scene. */
  board: HTMLElement
}

export const FLIGHT_TAP_DISTANCE = 6

// The library releases any pointer capture granted inside a Surface, so a
// touch on a card lost its implicit capture, was hit-tested on every move,
// and a release above the site's iframe went to the shell page: the card
// stayed held, or the wad stayed in the hand (2026-12-15, m4max: 4 of 4
// touch releases 20 px above the frame lost). The board, outside every
// Surface, keeps the hand's pointer from the press until the gesture ends.
export function capturePointer(board: HTMLElement, pointerId: number): void {
  if (!board.hasPointerCapture(pointerId)) board.setPointerCapture(pointerId)
}

/** The hand takes the card: only its pointer moves it, and the board keeps that pointer. */
export function takeHand(flight: GestureFlight, pointerId: number, board: HTMLElement): void {
  capturePointer(board, pointerId)
  flight.pointerId = pointerId
  board.toggleAttribute('data-hand', true)
}

/**
 * The hand lets go: no pointer moves the card, and the board gives its pointer
 * back. The board keeps `data-hand` while another hand holds another card.
 */
export function dropHand(flight: GestureFlight, board: HTMLElement, flights: ReadonlyMap<string, GestureFlight>): void {
  const hand = flight.pointerId
  flight.pointerId = null
  const held = [...flights.values()].some((other) => other.pointerId !== null)
  board.toggleAttribute('data-hand', held)
  if (hand !== null && board.hasPointerCapture(hand)) board.releasePointerCapture(hand)
}

/** The airborne card the pointer `pointerId` holds, if any. */
export function heldBy<F extends GestureFlight>(flights: ReadonlyMap<string, F>, pointerId: number): F | null {
  for (const flight of flights.values()) if (flight.pointerId === pointerId) return flight
  return null
}

/**
 * How a crumple the scene can no longer draw ends on the page. A thrown or
 * formed wad deletes at once. A press still held on the ✕ deletes at its
 * click, as the ✕ does without a renderer, so sliding off still keeps the
 * card. A press that has dragged already called the delete off.
 */
export function crumpleEndOnPage(flight: GestureFlight): 'delete' | 'click' | 'keep' {
  if (flight.mode !== 'crumple') return 'keep'
  if (!flight.crumpleHeld || wadFormed(flight.crumpleT)) return 'delete'
  return hasDragged(flight) ? 'keep' : 'click'
}

/** A still press, or a tap, leaves the card in its slot: only a drag drops it elsewhere. */
export function hasDragged(flight: GestureFlight): boolean {
  return flight.farthest >= FLIGHT_TAP_DISTANCE
}

export function isFlightTap(distance: number, elapsedMs: number): boolean {
  return distance < FLIGHT_TAP_DISTANCE && elapsedMs < 320
}

export function floatFlight(flight: GestureFlight, toLiftPlane: (anchor: Vec3) => void, scrollTop: number): void {
  flight.floated = true
  flight.mode = 'float'
  flight.pointerId = null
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
export function attachFlightGestures<Col extends string, F extends GestureFlight<Col>>({
  flights,
  presses,
  dropTarget,
  aimTarget,
  sceneHolds,
  moveTo,
  snapshot,
  scrollTop,
  toLiftPlane,
  onFloat,
  cancelTapIntent,
  requestFrame,
  board,
}: GestureDeps<Col, F>): () => void {
  const onPress = (e: PointerEvent) => {
    if (e.isTrusted) presses.set(e.pointerId, { x: e.clientX, y: e.clientY, at: e.timeStamp })
  }
  const onPressEnd = (e: PointerEvent) => {
    if (e.isTrusted) presses.delete(e.pointerId)
  }
  // A second finger is trusted too, so a card's hand is the pointer that pressed it.
  const onMove = (e: PointerEvent) => {
    if (!e.isTrusted) return
    const f = heldBy(flights, e.pointerId)
    if (!f) return
    f.px = e.clientX
    f.py = e.clientY
    f.farthest = Math.max(f.farthest, Math.hypot(f.px - f.downX, f.py - f.downY))
    if (f.mode !== 'held' || !sceneHolds(f.id) || !hasDragged(f)) return

    const t = dropTarget(e.clientX, e.clientY, f.id)
    if (t) {
      snapshot()
      moveTo(t.col, t.index, f.id)
    }
  }

  const onUp = (e: PointerEvent) => {
    if (!e.isTrusted) return
    const f = heldBy(flights, e.pointerId)
    if (!f) return
    dropHand(f, board, flights)
    // Only a pointerup is the hand letting go where it is. A cancel, or the
    // board losing its capture, is the gesture taken away: the card goes
    // home without a tap or a new drop.
    const released = e.type === 'pointerup'
    if (released) {
      f.px = e.clientX
      f.py = e.clientY
      f.farthest = Math.max(f.farthest, Math.hypot(f.px - f.downX, f.py - f.downY))
    }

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
      if (!released || (!wadFormed(f.crumpleT) && hasDragged(f))) {
        f.mode = 'home'
        return
      }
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
    // A hand that went past the slop and came back still dragged.
    const tap = released && isFlightTap(f.farthest, performance.now() - f.downAt)
    if (tap && !f.floated) {
      floatFlight(f, toLiftPlane, scrollTop())
      onFloat?.(f)
      return
    }

    f.mode = 'home'
    // Hand the swing over as real velocity. It is already world px/s on
    // the plane the card was flying at, because that is what the damper
    // needed it to be — so there is no conversion to get wrong and no
    // screen-y-is-down sign to flip.
    f.plate.v.add(f.handVel)
    if (!released || !hasDragged(f)) return
    const drop = aimTarget(f)
    if (!drop) return
    if (!sceneHolds(f.id)) {
      f.pendingDrop = drop
      return
    }
    snapshot()
    moveTo(drop.col, drop.index, f.id)
  }

  // Escape always puts it back. A floating card is a modeless state and
  // modeless states need an exit that does not require aim. (Keyboard is not
  // guarded: the library relays no keyboard — typing through a surface is
  // real focus and real keys.) The one exception is a wad: once the sheet
  // has balled up, the delete goes on. It listens in the capture phase,
  // because an open Move panel stops the Escape that closes it.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    let landed = false
    for (const f of flights.values()) {
      if (f.mode === 'home' || (f.mode === 'crumple' && wadFormed(f.crumpleT))) continue
      f.mode = 'home'
      f.crumpleHeld = false
      dropHand(f, board, flights)
      landed = true
    }
    if (landed) requestFrame()
  }

  // A press outside a floating card lands it and does nothing else, as a
  // light-dismiss popover closes on an outside press. Anything else the press
  // reached, such as another card's drag, its ✕ or its checkbox, would act
  // under a card that still hangs over the board. A press the canvas gate
  // claims for a card in the scene comes back relayed into that card's
  // subtree; a press it leaves to the page reaches the scene root, unless it
  // lands on an airborne card the page still shows, as during its lift.
  //
  // The click that gesture produces is held back with it, and only that
  // click. A browser's click carries the pointerId of the press, and a click
  // from a key carries -1 (Pointer Events 3, the click event), so a key or
  // another finger acts as usual. The library relays its click as a plain
  // MouseEvent, with no pointerId, so a plain untrusted click is held back
  // only after a press the library relayed. A touch's click can follow its
  // release in a later task, so the hold ends TAP_CLICK_WAIT_MS after the
  // release, or when the window loses focus and the release may never come.
  //
  // A control drawn above the scene ([data-above-scene], the Undo bar) has no
  // card hanging over it, so a press there lands the floating cards and still
  // reaches the control.
  const scene = board.closest<HTMLElement>('.l14') ?? board
  let dismissed: { pointerId: number; relayed: boolean; ends: ReturnType<typeof setTimeout> | null } | null = null
  const endDismissal = () => {
    if (dismissed?.ends != null) clearTimeout(dismissed.ends)
    dismissed = null
  }
  const floating = () => [...flights.values()].filter((f) => f.mode === 'float')
  const landFloats = (e: PointerEvent, afloat: readonly F[]) => {
    e.preventDefault()
    e.stopImmediatePropagation()
    for (const f of afloat) f.mode = 'home'
    endDismissal()
    dismissed = { pointerId: e.pointerId, relayed: !e.isTrusted, ends: null }
    requestFrame()
  }
  const onScenePress = (e: PointerEvent) => {
    const afloat = floating()
    const id = closestFrom(e.target, '[data-card]')?.getAttribute('data-card')
    if (!e.isTrusted || !afloat.length || afloat.some((f) => f.id === id)) return
    if (closestFrom(e.target, '[data-above-scene]')) {
      for (const f of afloat) f.mode = 'home'
      requestFrame()
    } else {
      landFloats(e, afloat)
    }
  }
  const onRelayedPress = (e: PointerEvent) => {
    if (e.isTrusted) {
      if (dismissed?.pointerId === e.pointerId) endDismissal()
      return
    }
    const afloat = floating()
    const id = closestFrom(e.target, '[data-card]')?.getAttribute('data-card')
    if (!afloat.length || id == null || afloat.some((f) => f.id === id)) return
    landFloats(e, afloat)
  }
  const onDismissedRelease = (e: PointerEvent) => {
    if (!e.isTrusted || dismissed?.pointerId !== e.pointerId || dismissed.ends !== null) return
    if (e.type === 'pointercancel') endDismissal()
    else dismissed.ends = setTimeout(endDismissal, TAP_CLICK_WAIT_MS)
  }
  const onClick = (e: MouseEvent) => {
    if (!dismissed) return
    const pointerId = e instanceof PointerEvent ? e.pointerId : null
    const fromDismissedPress = pointerId === null ? dismissed.relayed && !e.isTrusted : pointerId === dismissed.pointerId
    if (!fromDismissedPress) return
    endDismissal()
    e.preventDefault()
    e.stopImmediatePropagation()
  }

  // A cancelled pointerdown suppresses the compatibility mousedown, and
  // mousedown is what gives a framed document keyboard focus. Every press on
  // the board is cancelled (beginDrag, the plain carry, the ✕, and the
  // library's gate on the canvas), so inside the site's iframe Escape went to
  // the shell page and a floating card could not be landed (2026-12-15, m2:
  // 0 of 3 shell runs, `frameHasFocus: false` after the press).
  const focusScene = (event: PointerEvent) => {
    if (event.isTrusted && !document.hasFocus()) window.focus()
  }
  const onLostCapture = (e: PointerEvent) => {
    if (e.target === board) onUp(e)
  }
  const cancelTap = (event: Event) => {
    if (event.isTrusted) cancelTapIntent?.()
  }
  window.addEventListener('pointerdown', onPress, true)
  // The gate stops a release it claims at document capture.
  window.addEventListener('pointerup', onPressEnd, true)
  window.addEventListener('pointercancel', onPressEnd, true)
  window.addEventListener('pointerdown', focusScene, true)
  window.addEventListener('pointerdown', onRelayedPress, true)
  window.addEventListener('click', onClick, true)
  window.addEventListener('pointerup', onDismissedRelease, true)
  window.addEventListener('pointercancel', onDismissedRelease, true)
  window.addEventListener('blur', endDismissal)
  scene.addEventListener('pointerdown', onScenePress, true)
  window.addEventListener('pointerdown', cancelTap, true)
  window.addEventListener('pointercancel', cancelTap, true)
  window.addEventListener('keydown', cancelTap, true)
  window.addEventListener('wheel', cancelTap, true)
  window.addEventListener('blur', cancelTap)
  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onUp, true)
  window.addEventListener('lostpointercapture', onLostCapture, true)
  window.addEventListener('keydown', onKey, true)
  return () => {
    window.removeEventListener('pointerdown', onPress, true)
    window.removeEventListener('pointerup', onPressEnd, true)
    window.removeEventListener('pointercancel', onPressEnd, true)
    window.removeEventListener('pointerdown', focusScene, true)
    window.removeEventListener('pointerdown', onRelayedPress, true)
    window.removeEventListener('click', onClick, true)
    window.removeEventListener('pointerup', onDismissedRelease, true)
    window.removeEventListener('pointercancel', onDismissedRelease, true)
    window.removeEventListener('blur', endDismissal)
    endDismissal()
    scene.removeEventListener('pointerdown', onScenePress, true)
    window.removeEventListener('pointerdown', cancelTap, true)
    window.removeEventListener('pointercancel', cancelTap, true)
    window.removeEventListener('keydown', cancelTap, true)
    window.removeEventListener('wheel', cancelTap, true)
    window.removeEventListener('blur', cancelTap)
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onUp, true)
    window.removeEventListener('lostpointercapture', onLostCapture, true)
    window.removeEventListener('keydown', onKey, true)
  }
}
