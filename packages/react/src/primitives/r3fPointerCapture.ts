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
//
// A press that can open the context menu, by the right button or with Ctrl held,
// captures at its first drag move or its release. Captured at the pointerdown, it
// lost the next click on the page in Safari: an element that had the pointer when
// the menu opened gets that click, even if it let go as the menu opened
// (platform.md #57, measured 2026-12-24, Safari 27.3.1). On macOS a press whose
// menu opens gets neither. A right-button drag in a page that prevents the menu
// gets both. A move that names a button is not a drag. In Safari one stands for
// the `pointerdown` of a press after a select's list, before the menu opens.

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

/** Captures `event`'s pointer to its mesh, at the first drag move or the release when the press can open a menu. Returns the release. */
export function captureR3fPointer(event: ThreeEvent<PointerEvent>): () => void {
  // SAFETY: R3F assigns `target` from handleIntersects' raycastEvent, an
  // object carrying these two methods for every mesh pointer event
  // (@react-three/fiber 9, events.ts). Only those two are called here.
  const target = event.target as R3fCaptureTarget | null
  if (!target) throw new Error('React Three Fiber gave this pointer event no capture target')
  const pointerId = event.pointerId
  const capture = () => ask(() => target.setPointerCapture(pointerId))
  const release = () => ask(() => target.releasePointerCapture(pointerId))
  const canOpenMenu = event.button === 2 || event.ctrlKey
  if (!canOpenMenu) {
    capture()
    return release
  }
  const waiting = new AbortController()
  const captureAfterMenu = (next: PointerEvent) => {
    const isDragMove = next.button === -1 && next.buttons !== 0
    const noMenuOpened = next.type === 'pointerup' || isDragMove
    if (next.pointerId !== pointerId || !noMenuOpened) return
    waiting.abort()
    capture()
  }
  const view = event.nativeEvent.view ?? window
  for (const type of ['pointermove', 'pointerup'] as const) {
    view.addEventListener(type, captureAfterMenu, { capture: true, signal: waiting.signal })
  }
  return () => {
    const hasCaptured = waiting.signal.aborted
    waiting.abort()
    if (hasCaptured) release()
  }
}
