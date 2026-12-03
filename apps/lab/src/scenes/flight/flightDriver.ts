// Flight per-frame simulation driver — steps rigid-plate physics, crumple,
// density tiering, pixel-grid rest snapping, and aero bend uniforms.
//
// Ownership: `flightPhysicsLaw.ts` owns pure rigid-body & bend math; this
// module drives one `Flight` per GPU frame inside `Surface.onFrame`.

import type { SurfaceFrameContext } from '@petepetrash/munari/gpu'
import type { FlightCardAeroUniforms } from './flightCard.material.gen'
import { densityScheduleStep } from './flightDensityLaw'
import { Quat, Vec3, planeScale, quatToEulerZyx, screenToPlane } from './flightMath'
import {
  CRUMPLE_RISE_T,
  type AeroFollow,
  type Plate,
  aeroFollowStep,
  aeroReach,
  atRest,
  crumplePhase,
  makePlate,
  stepFree,
  stepHeld,
  wadOffscreen,
} from './flightPhysicsLaw'

export const FOV = 42
export const LIFT_Z = 96
export const LIFT_T = 0.22
export const ADMIT = 1e-3
export const CRUMPLE_Z = 55
const HAND_TAU = 0.022

export interface Flight {
  id: string
  w: number
  h: number
  hold: Vec3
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
  floated: boolean
  px: number
  py: number
  handVel: Vec3
  prevTarget: Vec3
  handSeeded: boolean
  releaseVel: Vec3
  releaseX: number
  releaseY: number
  releaseAt: number
  releaseSeeded: boolean
  lift: number
  hiDensity: boolean
  done: boolean
}

export function createHeldFlight(id: string, rect: DOMRect, x: number, y: number, timeStamp: number): Flight {
  const plate = makePlate(rect.width, rect.height)
  const centerX = rect.left + rect.width / 2
  const centerY = rect.top + rect.height / 2
  plate.p.set(centerX - window.innerWidth / 2, window.innerHeight / 2 - centerY, 0)
  return {
    id,
    w: rect.width,
    h: rect.height,
    hold: new Vec3(x - centerX, centerY - y, 0),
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
    floated: false,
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
  }
}

export const FLAT = new Quat()
const _target = new Vec3()
const _spinQ = new Quat()
const _spinAxis = new Vec3()
const _pressWorld = new Vec3()
const _handRaw = new Vec3()
const _releaseFrom = new Vec3()
const _releaseTo = new Vec3()
const _releaseRaw = new Vec3()
const _poseQuat = new Quat()

function releasePlaneZ(f: Flight): number {
  const e = 1 - Math.pow(1 - f.lift, 3)
  return (f.mode === 'crumple' ? CRUMPLE_Z : LIFT_Z) * e
}

export function resetReleaseSample(f: Flight, x: number, y: number, at: number): void {
  f.releaseVel.set(0, 0, 0)
  f.releaseX = x
  f.releaseY = y
  f.releaseAt = at
  f.releaseSeeded = false
}

export function sampleRelease(f: Flight, e: PointerEvent, camZ: number): void {
  const viewW = window.innerWidth
  const viewH = window.innerHeight
  const z = releasePlaneZ(f)
  screenToPlane(f.releaseX, f.releaseY, viewW, viewH, camZ, z, _releaseFrom)
  screenToPlane(e.clientX, e.clientY, viewW, viewH, camZ, z, _releaseTo)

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
  vw: number,
  vh: number,
  camZ: number,
  firstOwnedFrame: boolean,
  onCrumpled: () => void,
): number {
  f.crumpleT += dt
  const ph = crumplePhase(f.crumpleT, f.crumpleHeld)
  if (f.crumpleHeld) {
    f.lift = Math.min(1, f.lift + dt / LIFT_T)
    const e = 1 - Math.pow(1 - f.lift, 3)
    screenToPlane(f.px, f.py, vw, vh, camZ, CRUMPLE_Z * e, _target)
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
    const wm = planeScale(camZ, f.plate.p.z)
    const wr = (Math.hypot(f.w, f.h) / 2 + 240) * wm
    if (wadOffscreen(f.plate.p.x * wm, f.plate.p.y * wm, wr, vw, vh)) {
      f.done = true
      onCrumpled()
    }
  }
  return ph.crush
}

function stepFlightMode(
  f: Flight,
  dt: number,
  vw: number,
  vh: number,
  camZ: number,
  crossing: number,
  firstOwnedFrame: boolean,
  slotRect: (id: string) => DOMRect | null,
  scrollTop: () => number,
  onCrumpled: () => void,
  onLanded: () => void,
): number {
  let crush = 0
  if (crossing <= 0) {
    if (f.mode === 'held' || (f.mode === 'crumple' && f.crumpleHeld)) {
      screenToPlane(f.px, f.py, vw, vh, camZ, 0, _target)
      trackHand(f, dt, _target)
    }
  } else if (f.mode === 'held') {
    f.lift = Math.min(1, f.lift + dt / LIFT_T)
    const e = 1 - Math.pow(1 - f.lift, 3)
    screenToPlane(f.px, f.py, vw, vh, camZ, LIFT_Z * e, _target)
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
    crush = stepCrumple(f, dt, vw, vh, camZ, firstOwnedFrame, onCrumpled)
  } else {
    const r = slotRect(f.id)
    if (r) _target.set(r.left + r.width / 2 - vw / 2, vh / 2 - (r.top + r.height / 2), 0)
    else _target.set(f.plate.p.x, f.plate.p.y, 0)
    stepFree(f.plate, dt, _target, FLAT)
    if (!f.done && atRest(f.plate, _target)) {
      f.done = true
      onLanded()
    }
  }
  return crush
}

export function crumpleInFlight(
  f: Flight,
  e: React.PointerEvent<HTMLButtonElement> | undefined,
  cardEl: HTMLElement | null,
  camZ: number,
): void {
  f.mode = 'crumple'
  f.crumpleT = 0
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
    const m = planeScale(camZ, _pressWorld.z)
    f.px = window.innerWidth / 2 + _pressWorld.x * m
    f.py = window.innerHeight / 2 - _pressWorld.y * m
    f.handVel.set(0, 0, 0)
    resetReleaseSample(f, f.px, f.py, performance.now())
  } else {
    f.crumpleHeld = false
    f.spin.set(
      (Math.random() - 0.5) * 2.0,
      (Math.random() - 0.5) * 2.0,
      (Math.random() - 0.5) * 5.0,
    )
  }
}

export function stepFlightFrame(params: {
  readonly ctx: SurfaceFrameContext<FlightCardAeroUniforms>
  readonly flight: Flight
  readonly reduced: boolean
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
  const { ctx, flight: f, reduced, density, wadSeed, aeroSm, ownedLastFrame, cardRef } = params
  const crossing = ctx.presentation === 'scene' ? Math.max(ADMIT, Math.min(1, f.plate.p.z / LIFT_Z)) : 0
  const firstOwnedFrame = crossing > 0 && !ownedLastFrame.current
  ownedLastFrame.current = crossing > 0
  const dt = Math.min(Math.max(ctx.dtMs, 1) / 1000, 1 / 30)
  const vw = ctx.viewport.width
  const vh = ctx.viewport.height
  const camZ = ctx.viewport.cameraZ

  const crush = reduced
    ? 0
    : stepFlightMode(
        f,
        dt,
        vw,
        vh,
        camZ,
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
  const pz = f.plate.p.z
  _poseQuat.copy(f.plate.q)
  let sx = 1
  let sy = 1

  const mag = planeScale(camZ, pz)
  const supply = density / Math.max(ctx.viewport.dpr || 1, 1)
  if (f.mode !== 'crumple' && Math.abs(mag - supply) < supply * 0.02) {
    const edge = Math.hypot(f.w, f.h) / 2
    const speed = crossing <= 0 ? 0 : f.plate.v.length() + f.plate.w.length() * edge
    const settle = 1 - Math.min(1, Math.max(0, (speed - 2) / 28))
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
  if (reduced || crossing <= 0) {
    aeroSm.amt = 0
  } else {
    amp = aeroFollowStep(aeroSm, f.plate.v.x, f.plate.v.y, dt, f.mode !== 'home')
  }
  const reach = aeroReach(aeroSm.dirX, aeroSm.dirY, f.w, f.h, f.hold.x, f.hold.y)
  ctx.setUniforms({
    aeroPack: [aeroSm.dirX, aeroSm.dirY, amp, reach],
    aeroGrab: [f.hold.x, f.hold.y, 0.5, 2.5],
    wad: [crush, wadSeed, Math.min(f.w, f.h) * 0.3, 0],
  })

  return !f.done
}
