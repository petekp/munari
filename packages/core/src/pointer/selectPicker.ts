// Select picker — the browser's own picker of a `<select>` or a date or time
// field, opened by a relayed press or by the keyboard over the control the user
// sees.
//
// The law: a relayed press never changes a select's value. The browser opens a
// picker at the select's own box, and parked content rests somewhere else, so
// the host stands with the pressed point under the pointer until the picker
// closes. Before this, the relay stepped the value to the next option, and a
// tap on an overlapped card changed a choice nobody made (2026-12-24,
// Chrome 159, decisions.md #139).
//
// A key opens the picker by itself, as its default action, and which keys do
// differs by browser and platform. So at every `keydown` on a parked select the
// host stands with the select over its drawn place, and the key does the rest.
// Before this, the picker opened at the parked place, or with snapDOM not at
// all (Chrome 158 on Linux, 2026-12-24).
//
// The host has to stay for as long as the picker is open. Chrome on macOS and
// Firefox leave an open picker where it is. Chrome on Linux moves it with the
// select, and closes it once a snapDOM host is back off screen (measured
// 2026-12-24, Chrome 158).
//
// A date or time field opens at a tap's click. For a mouse, the browser opens it from
// its own press on the icon (selectUnderMouse.ts). Safari also opens one for a script's
// click, at the field's own box: 100,000 px off screen until the host stood for that
// click too (WebKit 27.2, 2026-12-27).
//
// Ownership: pressMouse.ts says which press opens a picker, and forwardEvents.ts
// hears the keys. Each binding says where it draws a control. No host stands
// while the native rig rides it (nativeRoute.ts).

import { lazyModule } from '../loading/lazyModule'
import { openHost } from '../paint/parkAway'
import { PARKED_HOST_ATTRIBUTE } from '../paint/parking'
import { startsPress } from './lostPress'
import { zIndexAbove } from './nativeRoute'
import { type PointerMirror, lastPointerPlace } from './pointerMirror'
import { copyOf, resend } from './relay'

export interface ClientPoint {
  readonly x: number
  readonly y: number
}

/** Where the caller draws the centre of `element`, which is in the parked `host`, or null when it draws another host. */
export type DrawnCentreOf = (element: Element, host: HTMLElement) => ClientPoint | null

type PickerControl = HTMLSelectElement | HTMLInputElement

const drawnCentres = new Set<DrawnCentreOf>()

/** The hosts standing for a picker, each with what puts it back. */
const standing = new WeakMap<HTMLElement, () => void>()
/** The hosts a native rig rides, whose content already stands where it is drawn. */
const ridden = new WeakSet<HTMLElement>()
/** The control that heard the key now down, whose default action can still open the picker. */
let keyedControl: PickerControl | null = null

/** Ends the stand of `host` and allows no other until the returned function runs. */
export function stopPickerStands(host: HTMLElement): () => void {
  standing.get(host)?.()
  ridden.add(host)
  return () => ridden.delete(host)
}

/** Asks `drawnCentreOf` about each control a key could open, until the returned function runs. */
export function placePickersBy(drawnCentreOf: DrawnCentreOf): () => void {
  drawnCentres.add(drawnCentreOf)
  return () => drawnCentres.delete(drawnCentreOf)
}

// Firefox 135 has showPicker and no `:open`. Its picker stays where it opened
// when the host goes back at once (measured 2026-12-24).
export function isOpen(control: PickerControl): boolean {
  return CSS.supports('selector(:open)') && control.matches(':open')
}

/**
 * The `translate` that moves `host` by (x, y) client px. An ancestor's
 * transform can scale or turn the host's own px, so each axis is measured.
 * Null when that ancestor is flat and no translate moves the host.
 */
function translateBy(host: HTMLElement, x: number, y: number): string | null {
  const cornerAt = (translate: string) => {
    host.style.translate = translate
    return host.getBoundingClientRect()
  }
  const span = 100
  const origin = cornerAt('0px 0px')
  const alongX = cornerAt(`${span}px 0px`)
  const alongY = cornerAt(`0px ${span}px`)
  const ax = (alongX.left - origin.left) / span
  const ay = (alongX.top - origin.top) / span
  const bx = (alongY.left - origin.left) / span
  const by = (alongY.top - origin.top) / span
  const area = ax * by - ay * bx
  if (Math.abs(area) < 1e-9) return null
  return `${(by * x - bx * y) / area}px ${(ax * y - ay * x) / area}px`
}

/** Stand `host` where its client point `from` lands on `to`, until the returned function runs. */
export function stand(host: HTMLElement, from: ClientPoint, to: ClientPoint, zIndex?: number): () => void {
  const pressed = host.getBoundingClientRect()
  standing.get(host)?.()
  const { translate, zIndex: parkedZIndex } = host.style
  const shut = openHost(host)
  const putBack = () => {
    standing.delete(host)
    shut()
    host.style.translate = translate
    host.style.zIndex = parkedZIndex
  }
  standing.set(host, putBack)
  host.style.translate = '0px 0px'
  const origin = host.getBoundingClientRect()
  const moved = translateBy(host, pressed.left + to.x - from.x - origin.left, pressed.top + to.y - from.y - origin.top)
  host.style.translate = moved ?? translate
  if (zIndex !== undefined) host.style.zIndex = String(zIndex)
  return putBack
}

/** Runs `putBack` once no picker is open and no key can open one, or once the control leaves the host. */
function putBackOnceClosed(host: HTMLElement, control: PickerControl, putBack: () => void) {
  const check = () => {
    const isStanding = standing.get(host) === putBack
    if (!isStanding) return
    const hasOpened = isOpen(control)
    // From here the picker's close ends the stand, whether or not the page hears the `keyup`.
    if (hasOpened) releasePickerKey()
    const isNeeded = (hasOpened || keyedControl === control) && host.contains(control)
    if (isNeeded) requestAnimationFrame(check)
    else putBack()
  }
  check()
}

/** A control on the native route already stands where the user sees it. */
function standableHostOf(control: Element): HTMLElement | null {
  const host = control.closest<HTMLElement>(`[${PARKED_HOST_ATTRIBUTE}]`)
  return host && !ridden.has(host) ? host : null
}

/** Whether `putBack` still answers for where `host` stands. */
export const isStandingBy = (host: HTMLElement, putBack: () => void) => standing.get(host) === putBack

const selectUnderMouse = lazyModule(() => import('./selectUnderMouse'), 'the mouse helper could not load, so a press may miss a select picker or a button inside a field.')
/** The control last hovered while its code was missing, and the mirror that hovers it. */
let awaiting: { readonly target: PickerControl; readonly mirror: PointerMirror } | null = null

/** Once a load settles: catches the press on the control if the mouse is still over it, or asks again. */
const catchAwaited = () => {
  const latest = awaiting
  awaiting = null
  if (latest && latest.mirror.hovered === latest.target) catchPressOn(latest.target, latest.mirror)
}

const DATE_TYPES = '[type="date"],[type="time"],[type="month"],[type="week"],[type="datetime-local"]'
const DATE_FIELD = `input:is(${DATE_TYPES}):enabled:read-write`
export const isDateField = (element: EventTarget | null): element is HTMLInputElement => element instanceof HTMLInputElement && element.matches(DATE_FIELD)
/** The fields in which the browser draws buttons of its own. */
const MOUSE_FIELDS = `input:is(${DATE_TYPES},[type="number"],[type="search"])`

export function prepareMouseControl() {
  selectUnderMouse(catchAwaited)
}

/** The controls whose press only the browser can make: its own buttons inside a field, and a select no script can open. */
export const mouseControls = () => MOUSE_FIELDS + ('showPicker' in HTMLSelectElement.prototype ? '' : ',select:not([multiple])')

/** A relayed click cannot hit a button the browser draws inside a field. */
export function catchPressOn(target: Element, mirror: PointerMirror) {
  const isField = target instanceof HTMLInputElement && target.matches(MOUSE_FIELDS)
  const isPicker = target instanceof HTMLSelectElement && !('showPicker' in target)
  if (!isField && !isPicker) return
  const place = lastPointerPlace()
  const host = standableHostOf(target)
  if (!host || !place || place.sample.pointerType === 'touch') return
  const loaded = selectUnderMouse(catchAwaited)
  if (loaded) loaded.standUnderMouse({ mirror, host, control: target }, place, { stand, isStandingBy, isOpen, copyOf, resend, zIndexAbove, lastPointerPlace, startsPress })
  else awaiting = { target, mirror }
}

/** Several meshes can draw one host. This takes the one nearest the pointer, and the first when no pointer has moved. */
function drawnCentre(control: PickerControl, host: HTMLElement): ClientPoint | null {
  const pointer = lastPointerPlace()
  let nearest: ClientPoint | null = null
  let nearestDistance = Infinity
  for (const drawnCentreOf of drawnCentres) {
    const centre = drawnCentreOf(control, host)
    const distance = centre && pointer ? Math.hypot(centre.x - pointer.x, centre.y - pointer.y) : 0
    if (!centre || (nearest && distance >= nearestDistance)) continue
    nearest = centre
    nearestDistance = distance
  }
  return nearest
}

/** At the user's `keydown`: stands a parked control where it is drawn, in case the key opens its picker. */
export function standForPickerKey({ target, isTrusted, repeat }: KeyboardEvent) {
  const opensPicker = target instanceof HTMLSelectElement || isDateField(target)
  if (!opensPicker || !isTrusted || isOpen(target)) return
  const host = standableHostOf(target)
  if (!host) return
  keyedControl = target
  const helper = selectUnderMouse.state()
  const isUnderMouse = helper !== null && helper !== 'unavailable' && helper.isUnderMouse(target)
  if (isUnderMouse || (repeat && standing.has(host))) return
  const drawn = drawnCentre(target, host)
  if (!drawn) return
  const { left, top, width, height } = target.getBoundingClientRect()
  putBackOnceClosed(host, target, stand(host, { x: left + width / 2, y: top + height / 2 }, drawn))
}

/** Once the key is up or the focus has moved, the key opens no picker. */
export function releasePickerKey() {
  keyedControl = null
}

/**
 * Runs `open`, which may open the picker of `control`, with the control standing where the user
 * pressed it: its content was pressed at `pressed` while the user's pointer was at `pointer`.
 * `open` gets the point where the pressed content is meanwhile.
 */
export function whileStanding(control: PickerControl, pressed: ClientPoint, pointer: ClientPoint, open: (at: ClientPoint) => void) {
  const host = isOpen(control) ? null : standableHostOf(control)
  if (!host) return open(pressed)
  const putBack = stand(host, pressed, pointer)
  try {
    open(pointer)
  } finally {
    putBackOnceClosed(host, control, putBack)
  }
}

/** Opens the picker of `control` where it stands. A control that cannot open keeps its focus and its value. */
export function showPickerOf(control: PickerControl) {
  if (isOpen(control)) return
  try {
    control.showPicker()
  } catch (error) {
    // The browser refuses without a recent press of the user's, and in a cross-origin iframe.
    if (!(error instanceof DOMException)) throw error
  }
}

/** Opens the picker of the pressed `select`. The points are those of `whileStanding`. */
export function openSelectPicker(select: HTMLSelectElement, pressed: ClientPoint, pointer: ClientPoint) {
  // Safari has no showPicker on a select (measured on WebKit 27.2 and iOS 26.2).
  const canOpen = 'showPicker' in select
  if (!canOpen && selectUnderMouse.failed()) selectUnderMouse.askNow(catchAwaited)
  if (canOpen) whileStanding(select, pressed, pointer, () => showPickerOf(select))
}
