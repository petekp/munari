// Surface control press — a press on a control (surfaceControls.ts), from the
// finger that starts it to its end.
//
// The law: a control owns its press. The page neither scrolls nor zooms under a
// finger on it, as for content with `touch-action: none`, because a scene object
// has no CSS to say so. A press that ends without a release reaches the control's
// `onPointerCancel`, then the same handler of each object between it and the
// Surface, until one stops propagation. The control hears no more of that press
// (pressReach.ts).
//
// The fault: the browser took a finger's drag on a control as a page scroll. The
// control heard one `onPointerDown` and two moves, and never an end. A 200 px drag
// scrolled the page 105 px, in both pointer modes, on HTML-in-canvas and snapDOM
// (Chrome 159, emulated touch, 2026-12-27). React Three Fiber 9.8.1 declares
// `onPointerCancel` for scene objects and never calls it.
//
// Ownership: useSurfaceTouchHold.ts starts this for each Surface. It listens on the
// canvas, where every press on the scene arrives, because a control that stops
// propagation keeps its press from the Surface's own handlers.
// surfaceTouchAction.ts keeps the page still.

import type { RefObject } from 'react'
import type { RootState, ThreeEvent } from '@react-three/fiber'
import { Raycaster, Vector3, type Mesh, type Object3D } from 'three'
import { onPressEnd } from '../pressEnd'
import { endCancelledPress } from './pressReach'
import { handlersOf } from './surfaceControls'
import { controlAt } from './surfaceHitRegion'
import { hasControl, type ControlHit } from './surfaceOcclusion'
import { aimAt } from './surfacePointerReading'
import type { SurfaceTouchHold } from './surfaceTouchAction'

// `touch-action: none` (touchAction.ts).
const NO_TOUCH_ACTION = 0

/** The cancel of `press`, with what R3F adds to an event it delivers to `eventObject`. */
function cancelOn(eventObject: Object3D, { hit }: ControlHit, press: PointerEventInit, state: RootState, stopPropagation: () => void): ThreeEvent<PointerEvent> {
  const { pointer, camera, raycaster, gl, internal } = state
  const canvas = gl.domElement
  const target = {
    hasPointerCapture: (id: number) => internal.capturedMap.get(id)?.has(eventObject) ?? false,
    setPointerCapture: (id: number) => canvas.setPointerCapture(id),
    releasePointerCapture: (id: number) => {
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
    },
  }
  const nativeEvent = new PointerEvent('pointercancel', press)
  const own = { ...hit, eventObject }
  const event = Object.assign(new PointerEvent('pointercancel', press), own, {
    intersections: [own], pointer, delta: 0, camera, ray: raycaster.ray, nativeEvent, stopped: false, stopPropagation,
    unprojectedPoint: new Vector3(pointer.x, pointer.y, 0).unproject(camera),
  })
  return Object.defineProperties(event, { target: { value: target }, currentTarget: { value: target } })
}

function cancelPress(control: ControlHit, press: PointerEventInit, state: RootState): void {
  let isStopped = false
  const stop = () => { isStopped = true }
  for (let object: Object3D | null = control.hit.object; object && object !== control.surface && !isStopped; object = object.parent) {
    handlersOf(object)?.onPointerCancel?.(cancelOn(object, control, press, state, stop))
  }
}

/** Follows each press on a control of the Surface at `meshRef`. Returns the stop. */
export function followControlPresses(canvas: HTMLCanvasElement, meshRef: RefObject<Mesh | null>, get: () => RootState, hold: SurfaceTouchHold): () => void {
  const listening = new AbortController()
  const { signal } = listening
  const ray = new Raycaster()
  const pressedControl = (event: PointerEvent) => {
    const mesh = meshRef.current
    const state = get()
    if (!mesh || event.target !== canvas || !hasControl(state, mesh)) return null
    if (!aimAt({ mesh, camera: state.camera, glCanvas: canvas }, ray, event.clientX, event.clientY)) return null
    const control = controlAt(state, ray)
    return control?.surface === mesh ? control : null
  }
  canvas.addEventListener('pointerdown', (event) => {
    const control = pressedControl(event)
    if (!control) return
    const { pointerId, pointerType, isPrimary, clientX, clientY } = event
    if (pointerType !== 'mouse') hold.press(pointerId, NO_TOUCH_ACTION, clientX, clientY)
    onPressEnd(pointerId, (isCancelled) => {
      hold.release(pointerId)
      if (!isCancelled) return
      const state = get()
      endCancelledPress(state, pointerId, control.hit.object)
      if (!signal.aborted) cancelPress(control, { pointerId, pointerType, isPrimary, clientX, clientY }, state)
    })
  }, { capture: true, signal })
  return () => listening.abort()
}
