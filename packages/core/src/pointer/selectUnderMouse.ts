// Native controls under the mouse — let the browser hit the buttons it draws
// inside a field, such as a search field's clear button, a number field's arrows
// and a date field's icon, or open a select where script cannot open its picker.
//
// The law: the select gets the browser's press, and everything else still
// goes the relay's way. Safari has no showPicker on a select, and opens the
// picker by itself for a press the select gets from the user. It chooses the
// element before the page hears `pointerdown`, so the select has to stand there
// first. Moved at `pointerdown`, it opened nothing (measured 2026-12-24,
// WebKit 27.2, decisions.md #139).
//
// A select in front of the canvas also takes the mouse from it. Left at that,
// the card lost its hover and stopped following the pointer (measured
// 2026-12-24, WebKit 27.2). The canvas gets copies of moves while a control
// stands under the pointer. A field keeps its trusted press and click because
// those buttons live inside the browser's shadow tree. It also stays in place
// until the release: put back during the press, a search field kept its text
// when the press lasted 30 ms or more (measured 2026-12-27, Chrome 159).
//
// The select stands only where the canvas is what the user sees. Without that
// check, on three.js, it covered a control drawn over the canvas and took its
// clicks (measured 2026-12-24, WebKit 27.2).
//
// Ownership: selectPicker.ts moves the host and puts it back. The relay owns
// hover and press state. This module gets its functions as arguments because
// importing them split code every page loads, which cost lazyCanvas 800 B
// (gzip, 2026-12-24).

import type { startsPress } from './lostPress'
import type { zIndexAbove } from './nativeRoute'
import type { PointerMirror, PointerPlace, lastPointerPlace } from './pointerMirror'
import type { resend } from './relay'
import type { ClientPoint, isOpen, isStandingBy, stand } from './selectPicker'

interface Hovered {
  readonly mirror: PointerMirror
  readonly host: HTMLElement
  readonly control: HTMLSelectElement | HTMLInputElement
}

interface Tools {
  readonly stand: typeof stand
  readonly isStandingBy: typeof isStandingBy
  readonly isOpen: typeof isOpen
  readonly resend: typeof resend
  readonly zIndexAbove: typeof zIndexAbove
  readonly lastPointerPlace: typeof lastPointerPlace
  readonly startsPress: typeof startsPress
}

interface Stand extends Hovered {
  readonly tools: Tools
  /** The renderer canvas, which the mouse would be over without the control. */
  readonly canvas: Element
  readonly zIndex: number
  readonly listening: AbortController
  putBack: () => void
  /** The browser gave the field the press now down, or the one whose click is still to come. */
  isFieldsPress: boolean
  /** The canvas prevented the press, so the browser would have sent it no mouse event until the release. */
  isMouseWithheld: boolean
}

/** A bent mesh gives a slightly different point at each move. Less than this shows no difference. */
const PLACE_TOLERANCE_PX = 0.5

let current: Stand | null = null

const holds = (parent: Element, target: EventTarget | null) => target instanceof Node && parent.contains(target)
const isStanding = ({ tools, host, putBack }: Stand) => tools.isStandingBy(host, putBack)
/** The browser holds a press on a field, and needs it in place until the release. A select's list takes that release. */
const isFieldPressed = (control: Hovered['control']) => control instanceof HTMLInputElement && control.matches(':active')
const needsStand = (control: Hovered['control']) => control instanceof HTMLInputElement
  ? control.matches(':enabled:read-write') && (control.type !== 'search' || control.value !== '')
  : !control.multiple && control.size <= 1 && !control.matches(':disabled')

function copyOf(event: MouseEvent): MouseEvent {
  if (event instanceof WheelEvent) return new WheelEvent(event.type, event)
  return event instanceof PointerEvent ? new PointerEvent(event.type, event) : new MouseEvent(event.type, event)
}

/** Whether the canvas is what the user sees at `place`, behind the host. */
const isCanvasSeenAt = ({ canvas, host }: Pick<Stand, 'canvas' | 'host'>, { x, y }: ClientPoint) =>
  document.elementsFromPoint(x, y).find((element) => !host.contains(element)) === canvas

/** The mouse left the control for something other than the canvas, and the canvas has not heard it leave. */
function tellCanvasOfLeaving({ canvas, tools }: Stand, event: MouseEvent) {
  tools.resend(canvas, copyOf(event))
  const { clientX, clientY, relatedTarget } = event
  const init = { clientX, clientY, relatedTarget }
  for (let left: Element | null = canvas; left && !holds(left, relatedTarget); left = left.parentElement) {
    tools.resend(left, event instanceof PointerEvent
      ? new PointerEvent('pointerleave', { ...init, pointerId: event.pointerId, pointerType: event.pointerType, isPrimary: event.isPrimary })
      : new MouseEvent('mouseleave', init))
  }
}

/** Whether the open press is one that opens the picker on the page: enabled, with the main button, and prevented by nobody. */
function isPickerPress({ mirror, control }: Stand, event: MouseEvent): boolean {
  const press = mirror.active
  const isPrevented = press?.pointerPrevented || press?.mousedownPrevented
  return event.button === 0 && press?.button === 0 && press.enabledSelect && !isPrevented && control.contains(press.target) && needsStand(control)
}

function onBoundary(event: MouseEvent) {
  if (!current || !event.isTrusted) return
  const { host, canvas, listening } = current
  const isLeaving = /out$|leave$/.test(event.type)
  if (holds(host, event.target)) {
    event.stopImmediatePropagation()
    const isStillOverCard = holds(host, event.relatedTarget) || holds(canvas, event.relatedTarget)
    if (event.type.endsWith('out') && !isStillOverCard) tellCanvasOfLeaving(current, event)
    return
  }
  const leavesCanvasForHost = isLeaving && holds(host, event.relatedTarget) && event.target instanceof Element && event.target.contains(canvas)
  if (leavesCanvasForHost) event.stopImmediatePropagation()
  else if (event.type === 'mouseover' && !isStanding(current)) {
    listening.abort()
    current = null
  }
}

const isOnField = ({ control }: Stand, event: MouseEvent) => control instanceof HTMLInputElement && event.target === control

function noteFieldsPress(standing: Stand, event: MouseEvent) {
  if (standing.tools.startsPress(event)) standing.isFieldsPress = isOnField(standing, event)
  else if (event.type === 'pointermove' && event.buttons === 0) standing.isFieldsPress = false
}

/**
 * An event the browser gives the content itself, of which the canvas hears nothing. A press that began
 * on the field stays the content's wherever it goes, so an ancestor that captured the pointer hears it.
 */
function isFieldsOwn(standing: Stand, event: MouseEvent): boolean {
  const isMove = event.type === 'pointermove' || event.type === 'mousemove'
  const isHover = isMove && !isFieldPressed(standing.control)
  return event.type !== 'wheel' && (standing.isFieldsPress || (isOnField(standing, event) && !isHover))
}

function onMouse(event: MouseEvent) {
  if (!current || !event.isTrusted) return
  noteFieldsPress(current, event)
  if (!holds(current.host, event.target) || isFieldsOwn(current, event)) return
  event.stopImmediatePropagation()
  const opensPicker = event.type === 'mousedown' && isPickerPress(current, event)
  if (event.type === 'mousedown' && !opensPicker) event.preventDefault()
  const copy = current.tools.startsPress(event) ? new PointerEvent('pointerdown', event) : copyOf(event)
  const continuesPress = current.mirror.active !== null && copy.type !== 'pointerdown'
  const isCanvasTarget = continuesPress || isCanvasSeenAt(current, { x: event.clientX, y: event.clientY })
  // The /gpu gate ends its hover at a move that lands on something else. three.js
  // relays that move, and would stand the control there again if it had gone back.
  if (isCanvasTarget || copy.type === 'pointermove') sendToCanvas(current, event, copy)
  if (opensPicker) endPress(current, event)
  const isInUse = current.tools.isOpen(current.control) || isFieldPressed(current.control)
  if (!isCanvasTarget && isStanding(current) && !isInUse) current.putBack()
}

/**
 * Ends the press on the canvas once it opens the picker, which takes the release.
 * Without this the next click anywhere on the page was lost: the canvas still held
 * the press, and three.js had captured the pointer (measured 2026-12-24, Safari 27.3.1).
 * R3F answers a pointercancel by ending the hover, so a move follows it.
 */
function endPress({ canvas, tools }: Stand, { clientX, clientY }: MouseEvent) {
  const sample = tools.lastPointerPlace()?.sample
  if (!sample) return
  if (canvas.hasPointerCapture(sample.pointerId)) canvas.releasePointerCapture(sample.pointerId)
  const released = { ...sample, buttons: 0, pressure: 0, bubbles: true, clientX, clientY }
  tools.resend(canvas, new PointerEvent('pointercancel', { ...released, button: 0 }))
  tools.resend(canvas, new PointerEvent('pointermove', { ...released, button: -1 }))
}

function sendToCanvas(standing: Stand, event: MouseEvent, copy: MouseEvent) {
  const { mirror, host, control, canvas, zIndex, tools } = standing
  if (event.type === 'pointermove' && event.buttons === 0) standing.isMouseWithheld = false
  if (standing.isMouseWithheld && /^mouse/.test(event.type)) return
  // The three.js gate takes a press only where its canvas is in front.
  host.style.zIndex = '-1'
  tools.resend(canvas, copy)
  if (isStanding(standing)) host.style.zIndex = String(zIndex)
  if (copy.type === 'pointerdown') {
    standing.isMouseWithheld = copy.defaultPrevented
    // three.js relays no move for a card that its mesh carried under a still mouse.
    if (isStanding(standing) && holds(control, mirror.active?.target ?? null)) align(standing, { x: event.clientX, y: event.clientY })
  } else if (copy.defaultPrevented && event.type !== 'mousedown') event.preventDefault()
}

function listen(host: HTMLElement): AbortController {
  const listening = new AbortController()
  const options = { capture: true, passive: false, signal: listening.signal }
  for (const type of ['pointerover', 'pointerenter', 'pointerout', 'pointerleave', 'mouseover', 'mouseenter', 'mouseout', 'mouseleave'] as const) {
    window.addEventListener(type, onBoundary, options)
  }
  for (const type of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'mousemove', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu'] as const) {
    window.addEventListener(type, onMouse, options)
  }
  // A non-passive listener on window would stall scrolling on the entire page.
  host.addEventListener('wheel', onMouse, options)
  return listening
}

/** Moves the host until the content's point under the mouse is where the mouse is. */
function align(standing: Stand, place: ClientPoint) {
  const { mirror, host, zIndex, tools } = standing
  const isAligned = isStanding(standing) && Math.hypot(mirror.at.x - place.x, mirror.at.y - place.y) < PLACE_TOLERANCE_PX
  if (isAligned) return
  standing.putBack = tools.stand(host, mirror.at, place, zIndex)
  mirror.at = { x: place.x, y: place.y }
}

/**
 * Gives a control its `:hover` under a mouse that stays still. Chrome looks for one only after a
 * layout, and moving an html-in-canvas host causes none. Without the hover, a search field's clear
 * button and a number field's arrows took no press on `/gpu` until the next mouse move (measured
 * 2026-12-28, Chrome 159). The host has a `top` and a `height`, so its `bottom` moves nothing.
 */
function causeLayout(host: HTMLElement) {
  host.style.bottom = host.style.bottom ? '' : '0px'
}

function letGoOnceLeft(standing: Stand) {
  if (standing !== current) return
  const { mirror, control, tools, host } = standing
  const place = tools.lastPointerPlace()
  const isHovered = place !== null && holds(control, mirror.hovered) && isCanvasSeenAt(standing, place)
  const isNeeded = isStanding(standing) && host.contains(control) && (tools.isOpen(control) || isFieldPressed(control) || (isHovered && needsStand(control)))
  if (isNeeded) requestAnimationFrame(() => letGoOnceLeft(standing))
  else {
    host.removeEventListener('wheel', onMouse, true)
    if (isStanding(standing)) standing.putBack()
  }
}

/** Whether `control` stands under the mouse now. */
export const isUnderMouse = (control: Element) => current !== null && current.control === control && isStanding(current)

/** Stands `control` under the mouse that hovers it, until the mouse leaves it and its picker is closed. */
export function standUnderMouse(hovered: Hovered, place: PointerPlace, tools: Tools) {
  const { mirror, host, control } = hovered
  const isHovering = place.sample.buttons === 0 && holds(control, mirror.hovered)
  if (!isHovering || !needsStand(control) || tools.isOpen(control)) return
  if (current && isStanding(current)) {
    if (current.control === control) {
      align(current, place)
      return
    }
    if (tools.isOpen(current.control)) return
    current.putBack()
  }
  const canvas = document.elementsFromPoint(place.x, place.y).find((element) => !host.contains(element))
  if (!(canvas instanceof HTMLCanvasElement)) return
  current?.listening.abort()
  current = { ...hovered, tools, canvas, zIndex: tools.zIndexAbove(canvas), listening: listen(hovered.host), putBack: () => {}, isFieldsPress: false, isMouseWithheld: false }
  align(current, place)
  causeLayout(host)
  letGoOnceLeft(current)
}
