// Hit area — an empty canvas laid over the renderer canvas, which takes the
// pointer in its place.
//
// The law: the renderer canvas takes the pointer where it shows a Surface, and
// the page has the rest. An element's `pointer-events` answers for its whole box,
// and a `clip-path` on the renderer canvas would clip the drawing too. So the
// renderer canvas stays clear, and this element, which draws nothing, is clipped
// to the outlines the binding gives it (hitOutline.ts).
//
// The fault: a mouse at rest on one relay card made the whole canvas take events.
// A finger on an empty part of the canvas then pressed the canvas and not the
// button under it, and the mouse's first move onto a button beside the card gave
// that button no hover (Chrome 159, three.js and `/gpu`, 2026-12-30).
//
// It is a `<canvas>`, so a listener that asks whether the pointer is on a canvas
// gets the same answer as on the renderer canvas. The user's event goes on from here
// through the canvas's ancestors, still trusted. The renderer canvas is not on that
// way, so it gets a copy, for a listener an app put on it, such as OrbitControls. A
// copy is untrusted and does not bubble, so only an ancestor's capture listener hears
// both. Preventing or stopping the copy does the same to the original. Boundary, touch
// and drag events are not copied.
//
// Ownership: each binding's pointer gate makes one area, and says when it takes the
// pointer and where. `isOnCanvas` is how other modules ask whether a target or a
// hit is the renderer canvas.

import { HIT_AREA_ATTRIBUTE, noteHitArea, rendererCanvasOf } from './hitAreaCanvas'
import { copyOf, resend } from './relay'

export interface HitArea {
  /** Takes the pointer inside `path`, in CSS px of the canvas's box, or over the whole box when it is null. */
  take(path: string | null): void
  /** Gives the pointer to the page. */
  release(): void
  isTaking(): boolean
  /** Whether `target` is this area while a path clips it, so the pointer is inside that path. */
  isInsidePath(target: EventTarget | null): boolean
  dispose(): void
}

// Written on the renderer canvas by its renderer, the gates, the touch arbiter or
// the app. The area has to stand and answer as the canvas would.
const MIRRORED = ['width', 'height', 'transform', 'transform-origin', 'z-index', 'display', 'visibility', 'cursor', 'touch-action', '-webkit-user-select'] as const

const COPIED = ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'mousemove', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'wheel'] as const

const copies = new WeakSet<Event>()

/** Whether `target` is `canvas`, content inside it, or its hit area. */
export function isOnCanvas(canvas: HTMLCanvasElement, target: EventTarget | null): boolean {
  return target instanceof Element && (rendererCanvasOf(target) === canvas || canvas.contains(target))
}

/** The top element at a client point if `canvas` took the pointer everywhere: the canvas, its hit area, or what the page draws over them. */
export function topmostOverCanvas(canvas: HTMLCanvasElement, x: number, y: number): Element | null {
  const top = document.elementFromPoint(x, y)
  if (isOnCanvas(canvas, top)) return top
  const held = canvas.style.pointerEvents
  canvas.style.pointerEvents = 'auto'
  const topWithCanvas = document.elementFromPoint(x, y)
  canvas.style.pointerEvents = held
  return topWithCanvas
}

/** Whether `event` is the copy the renderer canvas gets of an event its hit area took. */
export function isHitAreaCopy(event: Event): boolean {
  return copies.has(event)
}

function sendCopy(canvas: HTMLCanvasElement, event: MouseEvent): void {
  const copy = copyOf(event)
  // The constructor reads `bubbles` from the event it copies. This sets it alone.
  copy.initEvent(copy.type, false, copy.cancelable)
  copies.add(copy)
  copy.stopPropagation = () => {
    Event.prototype.stopPropagation.call(copy)
    event.stopPropagation()
  }
  copy.stopImmediatePropagation = () => {
    Event.prototype.stopImmediatePropagation.call(copy)
    event.stopPropagation()
  }
  resend(canvas, copy)
  if (copy.defaultPrevented) event.preventDefault()
}

/**
 * Gives the canvas the focus of a press on `area`. The browser focuses what was pressed after every listener has
 * had the chance to prevent it, so the area is focusable for that press and passes the focus on.
 */
function passFocusOn(area: HTMLCanvasElement, canvas: HTMLCanvasElement): void {
  const hide = () => {
    area.removeAttribute('tabindex')
    area.setAttribute('aria-hidden', 'true')
  }
  area.addEventListener('mousedown', () => {
    if (!canvas.hasAttribute('tabindex')) return
    // Chrome logs an error when something hidden from assistive technology takes the focus.
    area.removeAttribute('aria-hidden')
    area.tabIndex = -1
  })
  area.addEventListener('focus', () => {
    canvas.focus({ preventScroll: true })
    hide()
  })
  // The app can prevent the focus.
  area.addEventListener('mouseup', hide)
}

export function createHitArea(canvas: HTMLCanvasElement): HitArea {
  let element: HTMLCanvasElement | null = null
  let isTaking = false
  let isDisposed = false
  let clip = ''

  const mirror = () => {
    if (!element) return
    for (const name of MIRRORED) {
      const value = canvas.style.getPropertyValue(name)
      if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value)
    }
  }
  const watch = new MutationObserver(mirror)

  const create = () => {
    const made = canvas.ownerDocument.createElement('canvas')
    made.width = made.height = 0
    made.setAttribute(HIT_AREA_ATTRIBUTE, '')
    made.setAttribute('aria-hidden', 'true')
    // A page can style every canvas, so it is `opacity` that keeps this one unseen.
    made.style.cssText = 'position:absolute;opacity:0;margin:0;border:0;padding:0;pointer-events:none'
    // Not passive, because the canvas may prevent the wheel. Only a wheel on the area waits for this.
    for (const type of COPIED) made.addEventListener(type, (event) => sendCopy(canvas, event), { passive: false })
    passFocusOn(made, canvas)
    noteHitArea(made, canvas)
    return made
  }

  return {
    take(path) {
      // A gate that has gone can still end a press it held, after its canvas has a new gate.
      if (isDisposed) return
      element ??= create()
      if (!isTaking) {
        if (canvas.nextSibling !== element) canvas.after(element)
        mirror()
        watch.observe(canvas, { attributes: true, attributeFilter: ['style'] })
        element.style.pointerEvents = 'auto'
        isTaking = true
      }
      const left = `${canvas.offsetLeft}px`
      const top = `${canvas.offsetTop}px`
      if (element.style.left !== left) element.style.left = left
      if (element.style.top !== top) element.style.top = top
      const next = path ?? 'none'
      if (next === clip) return
      clip = next
      element.style.clipPath = next
    },
    release() {
      if (!isTaking || !element) return
      isTaking = false
      watch.disconnect()
      element.style.pointerEvents = 'none'
    },
    isTaking: () => isTaking,
    isInsidePath: (target) => isTaking && clip !== 'none' && target === element,
    dispose() {
      isDisposed = true
      isTaking = false
      watch.disconnect()
      element?.remove()
    },
  }
}
