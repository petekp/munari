// Camera controls suspension — gestures can overlap on independent presenters.
// Releasing one gesture must not restore controls that another still holds.
import { isRelayed, onPressLost } from '@munari/core'

export interface CameraControls { enabled?: boolean }
interface Suspension { claims: number; enabled: boolean }
const suspensions = new WeakMap<CameraControls, Suspension>()

export function suspendCameraControls(controls: CameraControls | null): () => void {
  if (!controls || controls.enabled === undefined) return () => {}
  const suspension = suspensions.get(controls) ?? { claims: 0, enabled: controls.enabled }
  suspensions.set(controls, suspension)
  suspension.claims++
  controls.enabled = false
  let released = false
  return () => {
    if (released) return
    released = true
    if (--suspension.claims === 0) {
      controls.enabled = suspension.enabled
      suspensions.delete(controls)
    }
  }
}

/** Suspends `controls` until the pointer that is pressing ends its press, wherever that happens. */
export function suspendCameraControlsForPress(controls: CameraControls | null, pointerId: number): void {
  if (!controls) return
  const resume = suspendCameraControls(controls)
  const listening = new AbortController()
  const end = () => {
    listening.abort()
    stopLost()
    resume()
  }
  const stopLost = onPressLost(end)
  const onEnd = (event: PointerEvent) => {
    if (event.pointerId === pointerId && !isRelayed(event)) end()
  }
  for (const type of ['pointerup', 'pointercancel'] as const) {
    window.addEventListener(type, onEnd, { capture: true, signal: listening.signal })
  }
}
