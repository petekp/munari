// Pointer look — finds what a three.js canvas shows under a mouse that does not
// move, after each frame it draws, and tells React Three Fiber.
//
// The law: the card, control or page the user sees under the mouse is the one
// that is hovered, whichever of them moved. Fiber raycasts only at a pointer
// event, so a card that an animation, the camera or a scroll brings under a still
// mouse sends none. The look asks the Surfaces' own hit regions after each drawn
// frame. When the answer differs from the last thing heard, it hands Fiber one move
// at the mouse's place, so the content, its cursor and the app's own handlers
// hear what a real move tells them. It never runs unless the canvas drew or
// moved on the page, so a still scene costs nothing.
//
// The fault: hover styles and the cursor waited for the next mouse move, in both
// pointer modes, while a `/gpu` card had them at once (headless Chrome 159,
// 2026-12-28). Two older loops ended a hover whose card had left. Both raycast on
// frames in which nothing had moved.
//
// Limit: a scene mesh that is neither a Surface nor a control on one starts no look.
//
// Ownership: CanvasPointerGate decides whether the canvas hears the mouse, and
// surfaceRelayHover.ts says which presenter hovers its content. The browser hovers a
// Surface that rides on the native route, and stillMouseHover.ts makes it look again.
// SurfaceHostBridge asks for a look. This module alone knows what the mouse was last over.

import type * as THREE from 'three'
import type { RootState } from '@react-three/fiber'
import { lastPointerPlace, onPressLost, releasedSample, type PointerPlace } from '@munari/core'
import { gateOf, HOVERED_CONTENT } from '../CanvasPointerGate'
import { controlAt } from './surfaceHitRegion'
import { sceneRoot } from './surfaceOcclusion'
import { pointOnCanvas } from './surfacePointerReading'

/** A point on a Surface, or a control. */
interface Pointed {
  readonly object: THREE.Object3D
  readonly instanceId?: number | undefined
  readonly u: number
  readonly v: number
}

interface Heard extends Pointed {
  readonly canvas: HTMLCanvasElement
  /** Ends the hover the relay gave the content, if it still has one. */
  readonly endRelay: () => void
  /** The look asked Fiber about this point, so Fiber's silence is its answer. */
  readonly isAsked: boolean
}

export interface PointerLook {
  /** Looks once the running script ends, so no handler runs inside a draw. */
  readonly request: () => void
  readonly dispose: () => void
}

interface OpenLook extends PointerLook {
  readonly leave: () => void
}

// One mouse is over one thing, however many canvases the page has.
let heard: Heard | null = null
const looks = new Map<HTMLCanvasElement, OpenLook>()

/** Records the point of a Surface at which its relay last heard the pointer. */
export function noteRelayed(canvas: HTMLCanvasElement, object: THREE.Object3D, u: number, v: number, endRelay: () => void): void {
  heard = { canvas, object, u, v, endRelay, isAsked: false }
}

/**
 * Asks `canvas` for a look. A Surface that stops hearing calls this, so the canvas
 * gives the page its content's place in that frame. A press heard before the next
 * frame hit the canvas and reached nobody: 15 of 29,252 presses on the stress page
 * (hosted runner, 2026-12-21).
 */
export function requestLook(canvas: HTMLCanvasElement): void {
  looks.get(canvas)?.request()
}

// The tolerance `/gpu` uses (gpuSurfaceHit.ts): a tenth of a pixel on a 1000 px card.
const SAME_POINT = 1e-4

const isSamePoint = (a: Pointed, b: Pointed) =>
  a.object === b.object && a.instanceId === b.instanceId && Math.abs(a.u - b.u) < SAME_POINT && Math.abs(a.v - b.v) < SAME_POINT

/** What the drawn frame shows at `place`, on the poses it was drawn with. */
function pointedAt(state: RootState, surfaces: readonly THREE.Object3D[], place: PointerPlace): Pointed | null {
  const point = pointOnCanvas(state.gl.domElement, place.x, place.y)
  if (!point) return null
  // Fiber's own raycaster carries the app's layers and range, and Fiber aims it afresh for each event.
  const { raycaster } = state
  raycaster.setFromCamera(point, state.camera)
  const control = controlAt(state, raycaster)
  if (control) return { object: control.hit.object, instanceId: control.hit.instanceId, u: 0, v: 0 }
  const own = surfaces.filter((surface) => sceneRoot(surface) === state.scene)
  const hit = raycaster.intersectObjects(own, false)[0]
  return hit ? { object: hit.object, u: hit.uv?.x ?? 0, v: hit.uv?.y ?? 0 } : null
}

/**
 * Does the user see the canvas at `place`? A field that stands under the mouse
 * (core/pointer/selectUnderMouse.ts) is part of the card this canvas hovers.
 */
function isInFront(canvas: HTMLCanvasElement, { x, y }: PointerPlace): boolean {
  const gate = gateOf(canvas)
  const top = document.elementFromPoint(x, y)
  const isOnHoveredContent = heard?.canvas === canvas && top !== null && top.closest(HOVERED_CONTENT) !== null
  return isOnHoveredContent || (gate ? gate.isTopmost(x, y) : canvas.contains(top))
}

/** The move Fiber hears. No listener on the page does, because the hand did not move. */
function moveAt(canvas: HTMLCanvasElement, place: PointerPlace): PointerEvent {
  const event = new PointerEvent('pointermove', { ...releasedSample(place.sample), clientX: place.x, clientY: place.y, button: -1, bubbles: true, cancelable: true, view: window })
  const rect = canvas.getBoundingClientRect()
  const offset = (at: number, start: number, shown: number, laidOut: number) => (shown > 0 ? ((at - start) / shown) * laidOut : 0)
  // Only a dispatch sets these. Fiber aims by the offsets, captures the pointer on
  // the target, and copies an event's enumerable fields.
  return Object.defineProperties(event, {
    target: { value: canvas, enumerable: true },
    offsetX: { value: offset(event.clientX, rect.left, rect.width, canvas.offsetWidth), enumerable: true },
    offsetY: { value: offset(event.clientY, rect.top, rect.height, canvas.offsetHeight), enumerable: true },
  })
}

export function createPointerLook(surfaces: () => readonly THREE.Object3D[], get: () => RootState): PointerLook {
  const canvas = get().gl.domElement

  const isFiberHovering = (object: THREE.Object3D) => {
    for (const hovered of get().internal.hovered.values()) if (hovered.object === object) return true
    return false
  }

  /**
   * Hands `next` the hover, and ends the one before it even when a handler of
   * the app throws. Fiber hears a move at `place`, or a leave without one.
   */
  const tell = (next: Pointed | null, place: PointerPlace | null) => {
    const last = heard
    heard = next && { ...next, canvas, endRelay: () => {}, isAsked: true }
    try {
      const { handlers } = get().events
      if (place) handlers?.onPointerMove(moveAt(canvas, place))
      else handlers?.onPointerLeave(new PointerEvent('pointerleave'))
    } finally {
      const isStillOver = last !== null && last.object === heard?.object
      if (!isStillOver) last?.endRelay()
    }
  }

  /** The place of a press that ended with no release. Its sample still says the button is down. */
  let lostAt: PointerPlace | null = null

  const isPressHeld = (place: PointerPlace | null) => {
    const isButtonDown = place !== null && place !== lostAt && place.sample.buttons !== 0
    return isButtonDown || get().internal.capturedMap.size > 0 || gateOf(canvas)?.holdsPress() === true
  }

  const isAnswered = (pointed: Pointed) =>
    heard?.canvas === canvas && isSamePoint(heard, pointed) && (heard.isAsked || isFiberHovering(pointed.object))

  const startHover = (pointed: Pointed, place: PointerPlace) => {
    if (heard && heard.canvas !== canvas) looks.get(heard.canvas)?.leave()
    gateOf(canvas)?.startAt(place.x, place.y)
    tell(pointed, place)
  }

  const endHover = (place: PointerPlace, isCanvasSeen: boolean) => {
    const gate = gateOf(canvas)
    gate?.clear()
    const hearsWholeCanvas = isCanvasSeen && !gate
    tell(null, hearsWholeCanvas ? place : null)
    for (const other of looks.values()) if (other !== self) other.request()
  }

  const moveHover = (place: PointerPlace, pointed: Pointed | null) => {
    const last = heard?.canvas === canvas ? heard : null
    const isUnchanged = pointed ? isAnswered(pointed) : !last
    if (isUnchanged) return
    const mayStart = get().events.enabled && place.sample.pointerType !== 'touch'
    if (!mayStart) {
      // The element a finger tapped keeps its hover until the card leaves, and so does a card whose app turned Fiber's events off.
      const hasCardLeft = last !== null && last.object !== pointed?.object
      if (hasCardLeft) endHover(place, false)
      return
    }
    const isCanvasSeen = isInFront(canvas, place)
    if (pointed && isCanvasSeen) startHover(pointed, place)
    else if (last) endHover(place, isCanvasSeen)
  }

  const look = () => {
    const place = lastPointerPlace()
    const gate = gateOf(canvas)
    const isHeld = isPressHeld(place)
    // A press that began on the page holds no canvas, and an armed one would take the page's next press.
    const mayClear = gate !== undefined && !gate.holdsPress()
    if (isHeld && !mayClear) return
    const pointed = place && pointedAt(get(), surfaces(), place)
    if (!pointed && mayClear) gate.clear()
    // Without a place, the mouse left the page and Fiber heard so, or a finger lifted and its tap keeps the hover.
    if (!isHeld && place) {
      moveHover(place, pointed)
      gate?.refit(place.x, place.y)
    }
  }

  let isQueued = false
  const self: OpenLook = {
    request() {
      if (isQueued) return
      isQueued = true
      queueMicrotask(() => {
        isQueued = false
        if (looks.get(canvas) === self) look()
      })
    },
    leave() {
      gateOf(canvas)?.clear()
      tell(null, null)
    },
    dispose() {
      listening.abort()
      stopLost()
      if (looks.get(canvas) === self) looks.delete(canvas)
      if (heard?.canvas === canvas) heard = null
    },
  }
  looks.set(canvas, self)

  // A held button stops the look, and the end of its press may draw nothing. In the
  // next task the gate, Fiber and the Surface have all ended the press. A handler that
  // stops the event below the window does not stop this.
  const lookAfterPress = () => { window.setTimeout(self.request) }
  const onLost = () => {
    lostAt = lastPointerPlace()
    lookAfterPress()
  }
  const listening = new AbortController()
  const options = { capture: true, signal: listening.signal }
  window.addEventListener('pointerup', (event) => { if (event.isTrusted) lookAfterPress() }, options)
  window.addEventListener('pointercancel', (event) => { if (event.isTrusted) onLost() }, options)
  const stopLost = onPressLost(onLost)
  return self
}
