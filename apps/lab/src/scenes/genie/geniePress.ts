// A Genie flight readied at the press — what a window or dock tile under a
// finger holds before the drag claims it.
//
// The law: a press starts the lift, and the page keeps the window until the
// claim. A press that comes to nothing leaves no trace.
//
// The fault, 2026-12-31: the lift started at the claim, 8 px into the drag, and
// needs about four frames. The window stood still while the finger moved on, for
// 68 ms down and 83 ms up (medians of 15 drags, iPhone 16 Pro, Safari).
//
// Ownership: this module owns the wait between the press and the claim. Genie.tsx
// owns the flight on either side of it.

import { flushSync } from 'react-dom'
import type { SurfacePresentation } from '@petepetrash/munari'
import { restingDrive, type DriveBox } from './genieDrive'
import type { GenieFlight } from './genieFlight'
import type { Dir, WinId } from './GenieGestures'

/** The presenter a press registers and its claim withdraws. It never proves, so
 *  the sheet mounts, captures and warms up while the page keeps the window. */
export const CLAIM_PRESENTER = 'genie-claim'

/** One flight in progress: the pose it took off from, and who owns t. */
export interface Airborne {
  /** Unique lifetime. A window can take off again before r3f has unmounted
   *  its prior Flight, so the window name alone is not a safe React key. */
  flightId: number
  f: GenieFlight
  drive: DriveBox
  /** Lets the page go. Null once the flight has taken off. */
  claim: (() => void) | null
}

export interface AirState {
  direction: Dir
  requestedPresentation: SurfacePresentation
  /** A press is down on the window or its tile, and nothing has moved yet. */
  prepared?: boolean
}

export type Air = Partial<Record<WinId, AirState>>

/** The windows that have left, without those a press only holds. */
export function takenOff(air: Air): Air {
  return Object.fromEntries(Object.entries(air).filter(([, state]) => !state.prepared))
}

export function pressedFlight(flightId: number, f: GenieFlight, to: Dir, claim: () => void): Airborne {
  const wall = to === 'restoring' ? 1 : 0
  return { flightId, f, drive: { ...restingDrive(), mode: 'grab', t: wall, grabT: wall, visibleT: wall }, claim }
}

/** Ends a readied flight that nothing claimed. */
export function dropPressed(
  flights: Map<WinId, Airborne>,
  setAir: (update: (air: Air) => Air) => void,
  id: WinId,
): void {
  const flight = flights.get(id)
  if (!flight?.claim) return
  flights.delete(id)
  // Committed before the next frame, which would otherwise let the page go.
  flushSync(() => setAir((air) => {
    const { [id]: _dropped, ...others } = air
    return others
  }))
  flight.claim()
}

/** The dock once a window has landed: wall 1 is the dock and wall 0 the desk. */
export function dockAfterLanding(docked: readonly WinId[], id: WinId, wall: 0 | 1): WinId[] {
  const others = docked.filter((x) => x !== id)
  return wall === 1 ? [...others, id] : others
}

/** The dock once the renderer is lost: a window in flight returns to the desk,
 *  and one whose tile is only pressed stays. */
export function dockAfterLoss(docked: readonly WinId[], flights: ReadonlyMap<WinId, Airborne>): WinId[] {
  return docked.filter((id) => !flights.has(id) || flights.get(id)?.claim)
}
