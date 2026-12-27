// Flight deletion and Undo — start from the original grip or reverse the
// departing card with its position, orientation and crease pattern intact.

import type { CameraViewport } from '@petepetrash/munari/gpu'
import { CRUMPLE_CRUSH_T, CRUMPLE_RISE_T } from './flightCrumpleLaw'
import { createHeldFlight, type Flight } from './flightDriver'
import { lazyTumble } from './flightGestures'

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
    lazyTumble(f.spin)
  }
  f.wadAt.copy(f.hold)
  return f
}

export function reverseCrumple(f: Flight): void {
  f.mode = 'home'
  f.restoring = true
  f.done = false
  f.ending = false
  f.deleting = false
  f.hiDensity = false
  f.pendingMove = null
  f.plate.v.multiplyScalar(-1)
  f.plate.w.copy(f.spin).multiplyScalar(-1)
  f.crumpleT = CRUMPLE_CRUSH_T + CRUMPLE_RISE_T
}
