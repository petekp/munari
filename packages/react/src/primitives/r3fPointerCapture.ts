// React Three Fiber pointer capture — the capture methods R3F puts on a mesh
// event's `target`.
//
// R3F types `target` as the DOM's `EventTarget | null`, but at run time it is
// a plain object whose `setPointerCapture` records the mesh as the pointer's
// capturer and then captures the pointer on the canvas. Guarding with
// `target instanceof Element`, as the 1-DOF controls did until 16 Dec 2026,
// is always false, so their drags never captured and stopped at the mesh's
// edge.
//
// The DOM refuses a capture in two ways. A pointer that is not active gives
// a NotFoundError: a touch after its pointerup, or a synthetic event whose
// pointerId no device owns. A document holding pointer lock, or a target no
// longer in the document, gives an InvalidStateError. R3F records its capture
// before asking the DOM and forgets it before releasing, so swallowing those
// refusals still leaves R3F's own record correct, and the press goes on
// without capture.

import type { ThreeEvent } from '@react-three/fiber'

interface R3fCaptureTarget extends EventTarget {
  setPointerCapture(pointerId: number): void
  releasePointerCapture(pointerId: number): void
}

function ask(call: () => void) {
  try {
    call()
  } catch (error) {
    const refused = error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'InvalidStateError')
    if (!refused) throw error
  }
}

/** Capture `event`'s pointer to its mesh; returns the release. */
export function captureR3fPointer(event: ThreeEvent<PointerEvent>): () => void {
  // SAFETY: R3F assigns `target` from handleIntersects' raycastEvent, an
  // object carrying these two methods for every mesh pointer event
  // (@react-three/fiber 9, events.ts). Only those two are called here.
  const target = event.target as R3fCaptureTarget | null
  if (!target) throw new Error('React Three Fiber gave this pointer event no capture target')
  const pointerId = event.pointerId
  ask(() => target.setPointerCapture(pointerId))
  return () => ask(() => target.releasePointerCapture(pointerId))
}
