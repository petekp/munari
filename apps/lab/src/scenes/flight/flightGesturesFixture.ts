import { cameraDistance, carryToPlane } from '@petepetrash/munari/gpu'
import { Vec3 } from './flightMath'
import { makePlate } from './flightPhysicsLaw'
import { attachFlightGestures, type GestureFlight } from './flightGestures'

// The lab's calibration at the reference viewport — the tests hand the
// gesture the same lift-plane carry the Board does.
const CAM_Z = cameraDistance(720, 42)
export const VIEWPORT = { left: 0, top: 0, width: 1280, height: 720, cameraZ: CAM_Z }
export const LIFT_Z = 96

export function makeFlight(
  over: Partial<GestureFlight> = {},
): GestureFlight {
  const plate = makePlate(240, 150)
  plate.p.set(300, -80, 96)
  return {
    id: 'card-1',
    mode: 'held',
    px: 369,
    py: 284,
    downAt: performance.now(),
    downX: 369,
    downY: 284,
    farthest: 0,
    floated: false,
    pointerId: 1,
    pendingDrop: null,
    crumpleHeld: false,
    crumpleT: 0,
    tossed: false,
    spin: new Vec3(),
    anchor: new Vec3(),
    anchorScroll: 0,
    hold: new Vec3(-40, 20, 0),
    handVel: new Vec3(120, -60, 0),
    plate,
    ...over,
  }
}

/**
 * happy-dom constructs every event with `isTrusted: false` — which is exactly
 * what the library's relays look like. For the hand we shadow the property
 * on the instance, which is also honest: only the platform can mint a trusted
 * event, and the platform is what we are standing in for.
 */
export function pointer(type: string, x: number, y: number, trusted: boolean, pointerId = 1) {
  const e = new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId })
  Object.defineProperty(e, 'isTrusted', { value: trusted })
  return e
}

export const moves = (calls: readonly string[]) => calls.filter((call) => call.startsWith('moveTo'))

let detach: (() => void) | null = null

export function detachGestures() {
  detach?.()
  detach = null
}

export function attach(
  flight: { current: GestureFlight | null },
  { drops = false, holds = true, also = [] }: { drops?: boolean; holds?: boolean; also?: readonly GestureFlight[] } = {},
) {
  const calls: string[] = []
  const dropTarget = (x: number, y: number) => {
    calls.push(`dropTarget ${x},${y}`)
    return drops ? { col: 'today', index: Math.floor(y / 100), before: null } : null
  }
  const flights = new Map<string, GestureFlight>()
  if (flight.current) flights.set(flight.current.id, flight.current)
  for (const other of also) flights.set(other.id, other)
  detach = attachFlightGestures({
    flights,
    presses: new Map(),
    dropTarget,
    aimTarget: (f) => dropTarget(f.px, f.py),
    sceneHolds: () => holds,
    moveTo: (col, index) => calls.push(`moveTo ${col},${index}`),
    snapshot: () => calls.push('snapshot'),
    scrollTop: () => 0,
    toLiftPlane: (a) => carryToPlane(a, CAM_Z, LIFT_Z),
    requestFrame: () => calls.push('frame'),
    board: document.body,
  })
  return calls
}
