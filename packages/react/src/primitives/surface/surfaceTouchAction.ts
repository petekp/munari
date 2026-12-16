// Surface touch arbiter — the renderer canvas keeps the touch-action of the
// Surface content a finger pressed.
//
// The browser picks a touch's panning and zooming at contact from the
// element it hit, the renderer canvas, before any script hears the press.
// No style written in `pointerdown` can change that gesture. What can is a
// cancelled `touchmove`: Chrome holds a touch's first move for a
// non-passive listener, and a cancelled one keeps the gesture off the
// compositor. Measured on an M2 MacBook Pro in headless Chrome 159 with
// emulated touch, 16 Dec 2026: an uncancelled 200 px swipe on the canvas
// scrolled the page 259 px and gave one pointermove then a pointercancel; a
// cancelled first move gave ten pointermoves, a pointerup and no scroll.
// Chrome dispatches `pointerdown` before `touchstart`, so the relay has
// already found the pressed element when the first move needs a verdict.
//
// A press with no allowance recorded, such as one on empty canvas, cancels
// nothing, so the page still scrolls under a finger that misses every
// Surface. A touch that begins while the page is still flinging reaches
// script uncancellable, and the browser keeps that whole gesture.
//
// Ownership: SurfaceMesh records each relayed touch press and its release;
// this module owns the canvas listener, shared by every Surface mesh on one
// canvas, and the law lives in touchAction.ts beside it.

import { TOUCH_AUTO, touchAllowanceOf, touchMoveAllowed } from './touchAction'

interface TouchPress {
  readonly allowed: number
  readonly x: number
  readonly y: number
}

interface TouchArbiter {
  readonly presses: Map<number, TouchPress>
  holders: number
  cancelling: boolean
  readonly dispose: () => void
}

const arbiters = new WeakMap<HTMLCanvasElement, TouchArbiter>()

function createArbiter(canvas: HTMLCanvasElement): TouchArbiter {
  const presses = new Map<number, TouchPress>()
  const onMove = (event: TouchEvent) => {
    if (!event.cancelable) return
    if (arbiter.cancelling) {
      event.preventDefault()
      return
    }
    if (presses.size === 0) return
    let verdict: boolean | null = true
    if (event.touches.length >= 2) {
      for (const press of presses.values()) {
        if (touchMoveAllowed(press.allowed, 0, 0, event.touches.length) === false) verdict = false
      }
    } else {
      const finger = event.targetTouches[0]
      const press = [...presses.values()].at(-1)
      if (!finger || !press) return
      verdict = touchMoveAllowed(press.allowed, finger.clientX - press.x, finger.clientY - press.y, 1)
    }
    if (verdict !== false) return
    arbiter.cancelling = true
    event.preventDefault()
  }
  const onEnd = (event: TouchEvent) => {
    if (event.targetTouches.length > 0) return
    arbiter.cancelling = false
    presses.clear()
  }
  canvas.addEventListener('touchmove', onMove, { passive: false })
  canvas.addEventListener('touchend', onEnd)
  canvas.addEventListener('touchcancel', onEnd)
  const arbiter: TouchArbiter = {
    presses,
    holders: 0,
    cancelling: false,
    dispose() {
      canvas.removeEventListener('touchmove', onMove)
      canvas.removeEventListener('touchend', onEnd)
      canvas.removeEventListener('touchcancel', onEnd)
    },
  }
  return arbiter
}

/**
 * Run `press`, which relays a touch press into `root`, and read the pressed
 * content's allowance when the relayed pointerdown reaches `root` in the
 * capture phase. The browser reads touch-action at contact, so a value the
 * content's own pointerdown handlers write must not change the gesture.
 */
export function pressWithTouchAllowance<T>(root: HTMLElement, press: () => T) {
  let allowed = TOUCH_AUTO
  const read = (event: Event) => {
    if (event.target instanceof Element) allowed = touchAllowanceOf(root, event.target)
  }
  root.addEventListener('pointerdown', read, { capture: true, once: true })
  try {
    const result = press()
    return { result, allowed }
  } finally {
    root.removeEventListener('pointerdown', read, { capture: true })
  }
}

/** A Surface mesh's share of its canvas's touch arbiter. */
export interface SurfaceTouchHold {
  /** A relayed touch press on content allowing `allowed` (touchAction.ts bits), at client point (x, y). */
  press(pointerId: number, allowed: number, x: number, y: number): void
  release(pointerId: number): void
  dispose(): void
}

export function holdSurfaceTouch(canvas: HTMLCanvasElement): SurfaceTouchHold {
  let arbiter = arbiters.get(canvas)
  if (!arbiter) {
    arbiter = createArbiter(canvas)
    arbiters.set(canvas, arbiter)
  }
  const shared = arbiter
  shared.holders++
  const mine = new Set<number>()
  let disposed = false
  return {
    press(pointerId, allowed, x, y) {
      if (disposed || allowed === TOUCH_AUTO) return
      mine.add(pointerId)
      shared.presses.set(pointerId, { allowed, x, y })
    },
    release(pointerId) {
      if (!mine.delete(pointerId)) return
      shared.presses.delete(pointerId)
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const pointerId of mine) shared.presses.delete(pointerId)
      mine.clear()
      if (--shared.holders > 0) return
      shared.dispose()
      arbiters.delete(canvas)
    },
  }
}
