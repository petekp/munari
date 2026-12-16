// Flight per-frame simulation driver — steps rigid-plate physics, crumple,
// density tiering, pixel-grid rest snapping, and aero bend uniforms.
//
// Ownership: `flightPhysicsLaw.ts` owns pure rigid-body & bend math; this
// module drives one `Flight` per GPU frame inside `Surface.onFrame`.

import { planeScale, planeToScreen, screenToPlane, type CameraViewport, type SurfaceFrameContext } from '@petepetrash/munari/gpu'
import type { FlightCardAeroUniforms } from './flightCard.material.gen'
import { densityScheduleStep } from './flightDensityLaw'
import type { ColId } from './FlightCardBody'
import { hasDragged, type PendingDrop } from './flightGestures'
import { Quat, Vec3, quatToEulerZyx } from './flightMath'
import { CRUMPLE_CRUSH_T, CRUMPLE_RISE_T, crumplePhase, wadFormed, wadOffscreen } from './flightCrumpleLaw'
import {
  type AeroFollow,
  type Plate,
  aeroFollowStep,
  aeroReach,
  atRest,
  makePlate,
  stepFree,
  stepHeld,
} from './flightPhysicsLaw'

export const FOV = 42
export const LIFT_Z = 96
export const LIFT_T = 0.22
export const ADMIT = 1e-3
export const CRUMPLE_Z = 55
const HAND_TAU = 0.022
// A pointer that has not moved for this long has stopped: Android's
// VelocityTracker uses the same 40 ms (ASSUME_POINTER_STOPPED_TIME), a little
// over two frames at 60 Hz.
const HAND_STOPPED_MS = 40
// How far a flick carries its card: the release point plus the release
// velocity times this, the distance UIKit's normal deceleration (0.998 per ms)
// lets a thrown view travel, as `0.998 / (1 - 0.998)` ms. Apple projects a
// thrown picture-in-picture window to its corner this way (WWDC 2018,
// "Designing Fluid Interfaces").
const FLICK_PROJECTION_S = 0.998 / (1 - 0.998) / 1000
// The depth between two airborne cards that meet at one altitude, so the card
// the hand touched last draws over the other. Two coplanar cards otherwise
// draw in the order their Surfaces registered (decisions.md #102). Kept under
// a pixel per card so a floating card stays within the 2 % density match its
// pixel snap needs.
export const STACK_STEP_Z = 0.75

/** A Move asked for while the card was in the air, applied once it lands. */
export interface PendingMove {
  readonly column: ColId
  readonly position: number
}

export interface Flight {
  id: string
  w: number
  h: number
  hold: Vec3
  /** Where on the card the sheet balls up: the grip when the crush began from flat, kept while it unfolds so a regrab does not move it. */
  wadAt: Vec3
  plate: Plate
  mode: 'held' | 'float' | 'home' | 'crumple'
  crumpleT: number
  crumpleHeld: boolean
  tossed: boolean
  spin: Vec3
  anchor: Vec3
  anchorScroll: number
  downAt: number
  downX: number
  downY: number
  farthest: number
  floated: boolean
  pointerId: number | null
  pendingDrop: PendingDrop<ColId> | null
  px: number
  py: number
  handVel: Vec3
  prevTarget: Vec3
  handSeeded: boolean
  releaseVel: Vec3
  releaseX: number
  releaseY: number
  /**
   * The event time of the last release sample, or null when no trusted event
   * has clocked one since the hand took hold.
   */
  releaseAt: number | null
  releaseSeeded: boolean
  lift: number
  hiDensity: boolean
  done: boolean
  /** The card asked the page for its slot; the flight ends once the page shows it. */
  ending: boolean
  /** The card crumpled away; the board deletes it once the page holds it. */
  deleting: boolean
  pendingMove: PendingMove | null
  /** The card's place among the airborne cards, the last touched highest, in STACK_STEP_Z steps. */
  stackZ: number
}

export function createHeldFlight(
  id: string,
  rect: DOMRect,
  x: number,
  y: number,
  timeStamp: number,
  viewport: CameraViewport,
): Flight {
  const plate = makePlate(rect.width, rect.height)
  const centerX = rect.left + rect.width / 2
  const centerY = rect.top + rect.height / 2
  screenToPlane(centerX, centerY, viewport, 0, plate.p)
  return {
    id,
    w: rect.width,
    h: rect.height,
    hold: new Vec3(x - centerX, centerY - y, 0),
    wadAt: new Vec3(),
    plate,
    mode: 'held',
    crumpleT: 0,
    crumpleHeld: false,
    tossed: false,
    spin: new Vec3(),
    anchor: new Vec3(),
    anchorScroll: 0,
    downAt: performance.now(),
    downX: x,
    downY: y,
    farthest: 0,
    floated: false,
    pointerId: null,
    pendingDrop: null,
    hiDensity: false,
    px: x,
    py: y,
    handVel: new Vec3(),
    prevTarget: new Vec3(),
    handSeeded: false,
    releaseVel: new Vec3(),
    releaseX: x,
    releaseY: y,
    releaseAt: timeStamp,
    releaseSeeded: false,
    lift: 0,
    done: false,
    ending: false,
    deleting: false,
    pendingMove: null,
    stackZ: 0,
  }
}

const FLAT = new Quat()
const _target = new Vec3()
const _grabPoint = new Vec3()
// The speed (px/s) at or below which a pose snaps fully to the pixel grid.
const SNAP_FULL_SPEED = 2
const REST_PX = 0.6
const _spinQ = new Quat()
const _spinAxis = new Vec3()
const _pressWorld = new Vec3()
const _handRaw = new Vec3()
const _releaseFrom = new Vec3()
const _releaseTo = new Vec3()
const _releaseRaw = new Vec3()
const _poseQuat = new Quat()
const _home = new Vec3()

function releasePlaneZ(f: Flight): number {
  const e = 1 - Math.pow(1 - f.lift, 3)
  return (f.mode === 'crumple' ? CRUMPLE_Z : LIFT_Z) * e
}

/** A card crumpling from rest: in the hand when a press started it, else falling at once. */
export function createCrumpleFlight(
  id: string,
  rect: DOMRect,
  press: Pick<PointerEvent, 'clientX' | 'clientY' | 'timeStamp'> | undefined,
  viewport: CameraViewport,
): Flight {
  const f = press
    ? createHeldFlight(id, rect, press.clientX, press.clientY, press.timeStamp, viewport)
    : createHeldFlight(id, rect, 0, 0, performance.now(), viewport)
  f.mode = 'crumple'
  f.crumpleHeld = Boolean(press)
  if (!press) {
    f.hold.set(0, 0, 0)
    f.spin.set(
      (Math.random() - 0.5) * 2.0,
      (Math.random() - 0.5) * 2.0,
      (Math.random() - 0.5) * 5.0,
    )
  }
  f.wadAt.copy(f.hold)
  return f
}

/** A trusted press: where and when the hand went down, in event time. */
export interface PressSample {
  readonly x: number
  readonly y: number
  readonly at: number
}

// A re-grab (through the library's relayed press) and a mid-air crumple start
// the clock at the trusted press the relay followed. The relayed event carries
// the relay's own time, and performance.now() runs ahead of the times trusted
// events carry: against either, a close first move clamped dt to 1 ms, so 5 px
// of travel read as 5000 px/s. Without a trusted press the next trusted event
// starts the clock, and the first interval is lost.
export function resetReleaseSample(f: Flight, press: PressSample | null): void {
  f.releaseVel.set(0, 0, 0)
  f.releaseX = press ? press.x : 0
  f.releaseY = press ? press.y : 0
  f.releaseAt = press ? press.at : null
  f.releaseSeeded = false
}

// A press's travel counts from where the browser put the pointer down. The
// plate's projected grip sits a fraction of a pixel off the drawn card, which
// is enough to read a 6 px slide as a tap.
function startTravel(f: Flight, press: PressSample | null): void {
  f.downAt = performance.now()
  f.downX = press ? press.x : f.px
  f.downY = press ? press.y : f.py
  f.farthest = 0
}

// The lift progress whose eased altitude is the plate's own. `lift` advances
// only while a hand holds the card, so a card floated by a quick tap kept a
// lower value than one floated by a slow tap at the same height, and a regrab
// aimed the hand and read its release on a lower plane than the card's.
function liftAt(z: number, plane: number): number {
  const eased = Math.min(1, Math.max(0, z / plane))
  return 1 - Math.cbrt(1 - eased)
}

// An airborne card taken back into the hand at a point on its face, in the
// plate's local coordinates.
export function regrabFlight(f: Flight, localX: number, localY: number, viewport: CameraViewport, press: PressSample | null): void {
  f.hold.set(localX, localY, 0)
  f.mode = 'held'
  f.lift = liftAt(f.plate.p.z, LIFT_Z)
  f.done = false
  f.handSeeded = false
  f.handVel.set(0, 0, 0)
  _pressWorld.copy(f.hold).applyQuaternion(f.plate.q).add(f.plate.p)
  const at = planeToScreen(_pressWorld, viewport)
  f.px = at.x
  f.py = at.y
  resetReleaseSample(f, press)
  f.pendingDrop = null
  f.pendingMove = null
  startTravel(f, press)
}

export function sampleRelease(f: Flight, e: PointerEvent, viewport: CameraViewport): void {
  if (f.releaseAt === null) {
    f.releaseX = e.clientX
    f.releaseY = e.clientY
    f.releaseAt = e.timeStamp
    return
  }
  // Browsers send a move only when the pointer moves, coalesced to one per
  // frame, so an event at the last position says nothing about speed until
  // the hand has been still long enough to have stopped. Fed in as a zero
  // sample, a release one frame after a 60 Hz flick's last move kept 47% of
  // the throw.
  if (e.clientX === f.releaseX && e.clientY === f.releaseY) {
    if (e.timeStamp - f.releaseAt > HAND_STOPPED_MS) f.releaseVel.set(0, 0, 0)
    return
  }
  const z = releasePlaneZ(f)
  screenToPlane(f.releaseX, f.releaseY, viewport, z, _releaseFrom)
  screenToPlane(e.clientX, e.clientY, viewport, z, _releaseTo)

  const dt = Math.max((e.timeStamp - f.releaseAt) / 1000, 0.001)
  _releaseRaw.copy(_releaseTo).sub(_releaseFrom).divideScalar(dt)
  if (f.releaseSeeded) {
    f.releaseVel.lerp(_releaseRaw, 1 - Math.exp(-dt / HAND_TAU))
  } else {
    f.releaseVel.copy(_releaseRaw)
  }
  f.releaseX = e.clientX
  f.releaseY = e.clientY
  f.releaseAt = e.timeStamp
  f.releaseSeeded = true
}

/**
 * Where a release carries its card: the release point projected along the
 * hand's last velocity, in client px. A still release projects to itself.
 */
export function releaseAim(f: Flight, viewport: CameraViewport) {
  const toScreen = planeScale(viewport.cameraZ, releasePlaneZ(f)) * FLICK_PROJECTION_S
  return { x: f.px + f.releaseVel.x * toScreen, y: f.py - f.releaseVel.y * toScreen }
}

function trackHand(f: Flight, dt: number, target: Vec3): void {
  if (!f.handSeeded) {
    f.handSeeded = true
    f.prevTarget.copy(target)
    f.handVel.set(0, 0, 0)
    return
  }
  _handRaw.copy(target).sub(f.prevTarget).divideScalar(Math.max(dt, 1e-4))
  f.handVel.lerp(_handRaw, 1 - Math.exp(-dt / HAND_TAU))
  f.prevTarget.copy(target)
}

function stepCrumple(
  f: Flight,
  dt: number,
  viewport: CameraViewport,
  firstOwnedFrame: boolean,
  onCrumpled: () => void,
): number {
  // A hand that dragged before the wad formed has called the delete off; the
  // crush waits for its release, which sends the card home. The clock stops
  // at the wad, so a call-off unfolds at once however long the ball was held.
  if (!(f.crumpleHeld && hasDragged(f) && !wadFormed(f.crumpleT))) f.crumpleT = Math.min(CRUMPLE_CRUSH_T, f.crumpleT + dt)
  const ph = crumplePhase(f.crumpleT, f.crumpleHeld)
  if (f.crumpleHeld) {
    f.lift = Math.min(1, f.lift + dt / LIFT_T)
    const e = 1 - Math.pow(1 - f.lift, 3)
    screenToPlane(f.px, f.py, viewport, CRUMPLE_Z * e, _target)
    if (firstOwnedFrame) f.prevTarget.copy(_target)
    trackHand(f, dt, _target)
    stepHeld(f.plate, dt, _target, f.hold, FLAT, f.handVel)
  } else if (!f.tossed && f.crumpleT <= CRUMPLE_RISE_T) {
    _target.set(f.plate.p.x, f.plate.p.y, CRUMPLE_Z)
    stepFree(f.plate, dt, _target, FLAT)
  } else {
    const drag = Math.exp(-dt / 0.9)
    f.plate.v.multiplyScalar(drag)
    if (ph.falling) f.plate.v.y -= 3400 * dt
    f.plate.p.addScaledVector(f.plate.v, dt)
    const rate = f.spin.length()
    if (rate > 1e-6) {
      _spinAxis.copy(f.spin).multiplyScalar(1 / rate)
      _spinQ.setFromAxisAngle(_spinAxis, rate * dt)
      f.plate.q.premultiply(_spinQ)
    }
  }
  if (!f.done && !f.crumpleHeld && f.crumpleT > CRUMPLE_RISE_T) {
    const wm = planeScale(viewport.cameraZ, f.plate.p.z)
    const wr = (Math.hypot(f.w, f.h) / 2 + 240) * wm
    if (wadOffscreen(f.plate.p.x * wm, f.plate.p.y * wm, wr, viewport.width, viewport.height)) {
      f.done = true
      onCrumpled()
    }
  }
  return ph.crush
}

export function stepFlightMode(
  f: Flight,
  dt: number,
  viewport: CameraViewport,
  crossing: number,
  firstOwnedFrame: boolean,
  slotRect: (id: string) => DOMRect | null,
  scrollTop: () => number,
  onCrumpled: () => void,
  onLanded: () => void,
): number {
  // A crumple called off before its wad formed unfolds at the rate it
  // crushed, in whatever mode it is now, and lands only once it is flat.
  if (f.mode !== 'crumple') f.crumpleT = Math.max(0, f.crumpleT - dt)
  let crush = crumplePhase(f.crumpleT).crush
  if (crossing <= 0) {
    if (f.mode === 'held' || (f.mode === 'crumple' && f.crumpleHeld)) {
      screenToPlane(f.px, f.py, viewport, 0, _target)
      trackHand(f, dt, _target)
    } else if (f.mode === 'home' && f.plate.p.z === 0) {
      // Sent home before its page handed it to the scene, as a card lifting
      // while scrolled out of view is: it never left its slot, so it has
      // landed. Waiting for the scene left a Move waiting on it until the
      // card was scrolled back into view.
      onLanded()
    }
  } else if (f.mode === 'held') {
    f.lift = Math.min(1, f.lift + dt / LIFT_T)
    const e = 1 - Math.pow(1 - f.lift, 3)
    screenToPlane(f.px, f.py, viewport, LIFT_Z * e, _target)
    if (firstOwnedFrame) f.prevTarget.copy(_target)
    trackHand(f, dt, _target)
    stepHeld(f.plate, dt, _target, f.hold, FLAT, f.handVel)
  } else if (f.mode === 'float') {
    _target.copy(f.anchor)
    _target.y += scrollTop() - f.anchorScroll
    if (firstOwnedFrame) f.prevTarget.copy(_target)
    trackHand(f, dt, _target)
    stepHeld(f.plate, dt, _target, f.hold, FLAT, f.handVel)
  } else if (f.mode === 'crumple') {
    crush = stepCrumple(f, dt, viewport, firstOwnedFrame, onCrumpled)
  } else {
    const r = slotRect(f.id)
    if (r) screenToPlane(r.left + r.width / 2, r.top + r.height / 2, viewport, 0, _target)
    else _target.set(f.plate.p.x, f.plate.p.y, 0)
    stepFree(f.plate, dt, _target, FLAT)
    if (!f.done && f.crumpleT === 0 && atRest(f.plate, _target)) {
      f.done = true
      onLanded()
    }
  }
  return crush
}

/** How near the card is to its slot: 1 over it, 0 from 260 px away. The slot's outline brightens with it (flight.css). */
export function nearHome(f: Flight, slot: DOMRect, viewport: CameraViewport): number {
  const home = screenToPlane(slot.left + slot.width / 2, slot.top + slot.height / 2, viewport, 0, _home)
  return Math.max(0, 1 - Math.hypot(f.plate.p.x - home.x, f.plate.p.y - home.y, f.plate.p.z) / 260)
}

export function crumpleInFlight(
  f: Flight,
  e: React.PointerEvent<HTMLButtonElement> | undefined,
  cardEl: HTMLElement | null,
  viewport: CameraViewport,
  trustedPress: PressSample | null,
): void {
  f.mode = 'crumple'
  f.pendingDrop = null
  f.done = false
  f.lift = 1
  f.tossed = false
  if (e && cardEl) {
    e.preventDefault()
    const r = cardEl.getBoundingClientRect()
    f.hold.set(e.clientX - (r.left + r.width / 2), r.top + r.height / 2 - e.clientY, 0)
    f.crumpleHeld = true
    f.spin.set(0, 0, 0)
    f.handSeeded = false
    _pressWorld.copy(f.hold).applyQuaternion(f.plate.q).add(f.plate.p)
    const press = planeToScreen(_pressWorld, viewport)
    f.px = press.x
    f.py = press.y
    f.handVel.set(0, 0, 0)
    resetReleaseSample(f, trustedPress)
    startTravel(f, trustedPress)
  } else {
    f.crumpleHeld = false
    f.spin.set(
      (Math.random() - 0.5) * 2.0,
      (Math.random() - 0.5) * 2.0,
      (Math.random() - 0.5) * 5.0,
    )
  }
  if (f.crumpleT === 0) f.wadAt.copy(f.hold)
}

export function stepFlightFrame(params: {
  readonly ctx: SurfaceFrameContext<FlightCardAeroUniforms>
  readonly flight: Flight
  readonly density: number
  readonly wadSeed: number
  readonly aeroSm: AeroFollow
  readonly ownedLastFrame: { current: boolean }
  readonly cardRef: { current: { position: Vec3; quaternion: Quat } | null }
  readonly slotRect: (id: string) => DOMRect | null
  readonly scrollTop: () => number
  readonly onAltitude: (hi: boolean) => void
  readonly onCrumpled: () => void
  readonly onLanded: () => void
}): boolean {
  const { ctx, flight: f, density, wadSeed, aeroSm, ownedLastFrame, cardRef } = params
  const crossing = ctx.presentation === 'scene' ? Math.max(ADMIT, Math.min(1, f.plate.p.z / LIFT_Z)) : 0
  const firstOwnedFrame = crossing > 0 && !ownedLastFrame.current
  ownedLastFrame.current = crossing > 0
  const dt = Math.max(ctx.dtMs, 1) / 1000

  const crush = stepFlightMode(
    f,
    dt,
    ctx.viewport,
    crossing,
    firstOwnedFrame,
    params.slotRect,
    params.scrollTop,
    params.onCrumpled,
    params.onLanded,
  )

  const hi = densityScheduleStep(f.hiDensity, {
    z: f.plate.p.z,
    liftZ: LIFT_Z,
    returning: f.mode === 'home',
    frozen: f.mode === 'crumple',
  })
  if (hi !== f.hiDensity) {
    f.hiDensity = hi
    params.onAltitude(hi)
  }

  let px = f.plate.p.x
  let py = f.plate.p.y
  // The stack step shrinks with altitude, so a landing card meets its slot flat.
  const pz = f.plate.p.z + f.stackZ * Math.min(1, Math.max(0, f.plate.p.z / LIFT_Z))
  _poseQuat.copy(f.plate.q)
  let sx = 1
  let sy = 1

  const edge = Math.hypot(f.w, f.h) / 2
  const speed = crossing <= 0 ? 0 : f.plate.v.length() + f.plate.w.length() * edge
  const floatSettled = f.mode === 'float' && crossing > 0 && speed <= SNAP_FULL_SPEED && floatAtAnchor(f, _target, edge)
  const mag = planeScale(ctx.viewport.cameraZ, pz)
  const supply = density / Math.max(ctx.viewport.dpr || 1, 1)
  if (f.mode !== 'crumple' && Math.abs(mag - supply) < supply * 0.02) {
    const settle = 1 - Math.min(1, Math.max(0, (speed - SNAP_FULL_SPEED) / 28))
    if (settle > 0) {
      const snap = ctx.snapPose(px, py, mag)
      px += settle * snap.dx
      py += settle * snap.dy
      _poseQuat.slerp(FLAT, settle)
      sx = 1 + settle * (snap.sx - 1)
      sy = 1 + settle * (snap.sy - 1)
    }
  }

  const [rx, ry, rz] = quatToEulerZyx(_poseQuat)
  ctx.setPose({ x: px, y: py, z: pz, rx, ry, rz, sx, sy, sz: 1 })
  cardRef.current = { position: f.plate.p, quaternion: f.plate.q }

  let amp = 0
  if (crossing <= 0) {
    aeroSm.amt = 0
  } else {
    amp = aeroFollowStep(aeroSm, f.plate.v.x, f.plate.v.y, dt, f.mode !== 'home')
  }
  // The shader balls the sheet up around its grab point.
  const grip = f.mode === 'crumple' || f.crumpleT > 0 ? f.wadAt : f.hold
  const reach = aeroReach(aeroSm.dirX, aeroSm.dirY, f.w, f.h, grip.x, grip.y)
  ctx.setUniforms({
    aeroPack: [aeroSm.dirX, aeroSm.dirY, amp, reach],
    aeroGrab: [grip.x, grip.y, 0.5, 2.5],
    wad: [crush, wadSeed, Math.min(f.w, f.h) * 0.3, 0],
  })

  // A settled float draws the same pixels every frame: its pose is fully
  // snapped (speed at or under SNAP_FULL_SPEED) and its bend has decayed to
  // exactly 0, once any unfold has finished. Asking for no more frames lets
  // an idle floating card cost nothing; scrolling, resizing, Escape, a
  // regrab, Move or ✕ ask again.
  return !f.done && !(floatSettled && amp === 0 && f.crumpleT === 0)
}

/**
 * The float spring's rest: the grab point on the anchor and the card flat,
 * each within the 0.6 px `atRest` allows a landing card. Speed alone cannot
 * say this, because a swinging card is momentarily still at each turn.
 */
function floatAtAnchor(f: Flight, anchor: Vec3, edge: number): boolean {
  _grabPoint.copy(f.hold).applyQuaternion(f.plate.q).add(f.plate.p)
  const q = f.plate.q
  const tilt = 2 * Math.acos(Math.min(1, Math.abs(q.x * FLAT.x + q.y * FLAT.y + q.z * FLAT.z + q.w * FLAT.w)))
  return _grabPoint.distanceTo(anchor) < REST_PX && tilt * edge < REST_PX
}
