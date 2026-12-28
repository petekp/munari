// Press mouse events — the `mousedown`, `mouseup`, `click` and `dblclick` of a
// relayed press, and the focus, caret and pickers that come with them.
//
// The law: a mouse sends them as its button moves. A touch sends all of them
// once it has lifted, and only for a tap (decisions.md #139).
//
// Ownership: forwardEvents.ts relays the pointer events and says when these go
// out. tapClick.ts keeps a tap until the browser's own click arrives.
// pressDefaults.ts does what the browser does by itself.

import type { RelayedPress } from './pointerMirror'
import { clickFocusingLabel, focusPressed } from './pressDefaults'
import { isSlider, pressText, tellPressSlider } from './pressCode'
import { relay } from './relay'
import { type ClientPoint, isDateField, openSelectPicker, showPickerOf, whileStanding } from './selectPicker'

type PressInit = PointerEventInit & MouseEventInit
type HitTest = (root: Element, x: number, y: number) => Element | null

/**
 * Relays a `mousedown`. False when a handler prevented it. Safari starts its own
 * drag for an untrusted one on a slider, and the slider then takes the real mouse
 * until the release. So this cancels the default action after the last listener.
 */
function relayDown(target: Element, event: MouseEvent) {
  if (!isSlider(target)) return relay(target, event)
  let isCancelledHere = false
  const cancel = () => {
    if (event.defaultPrevented) return
    isCancelledHere = true
    event.preventDefault()
  }
  window.addEventListener('mousedown', cancel)
  const isKept = relay(target, event)
  window.removeEventListener('mousedown', cancel)
  return isKept || isCancelledHere
}

export function relayMousedown(root: HTMLElement, press: RelayedPress, init: PressInit, deepestElementAt: HitTest) {
  press.mousedownPrevented = !relayDown(press.target, new MouseEvent('mousedown', { ...init, detail: press.count }))
  if (press.mousedownPrevented) return
  focusPressed(press.target)
  if (press.button !== 0) return
  pressText.tell('down', press, init, { root, focused: document.activeElement, relay, deepestElementAt })
  // A finger moved the slider at contact.
  if (!press.touch) tellPressSlider('down', press, init, relay)
  openPressedSelect(press, init)
}

/** The default action of `mousedown` on a select. A script's press opens none: nothing says where the user sees the select. */
function openPressedSelect(press: RelayedPress, init: PressInit) {
  const select = press.target.closest('select')
  const opens = press.enabledSelect && select?.matches(':disabled') === false
  if (!select || !press.place || !opens) return
  openSelectPicker(select, { x: init.clientX ?? 0, y: init.clientY ?? 0 }, press.place)
}

/**
 * The mouse events a real pointer sends around a release. A mouse ends the
 * press it began. A touch sends both once it lifts, only for a tap. One that
 * landed during a scroll leaves them to `relayTap`. A prevented `pointerdown`
 * sends neither. A slider's `change` follows a mouse's `mouseup`, and comes before
 * a finger's `mousedown`.
 */
export function relayMouseRelease(root: HTMLElement, press: RelayedPress | null, target: Element, init: PressInit, tapped: boolean, deepestElementAt: HitTest) {
  if (press?.touch) tellPressSlider('end', press)
  const sendsMouse = !press?.pointerPrevented && (!press?.touch || tapped)
  if (!sendsMouse) return
  if (press?.touch) relayMousedown(root, press, init, deepestElementAt)
  relay(target, new MouseEvent('mouseup', { ...init, detail: press?.count }))
  tellPressSlider('end', press)
}

/**
 * Sends a press's `click`. A tap anywhere on a date or time field also opens its picker, because
 * no script can read where the browser draws the icon. The field stands under the pointer for the
 * click, and for a click on its label, which the browser passes on to it.
 */
function sendClick(clickTarget: Element, init: PressInit, { touch, place }: RelayedPress) {
  const send = ({ x, y }: ClientPoint) => {
    const click = new MouseEvent('click', { ...init, clientX: x, clientY: y })
    clickFocusingLabel(clickTarget, () => relay(clickTarget, click))
    return !click.defaultPrevented
  }
  const pressed = { x: init.clientX ?? 0, y: init.clientY ?? 0 }
  const field = clickTarget.closest('label')?.control ?? clickTarget
  if (!isDateField(field) || !place) return send(pressed)
  whileStanding(field, pressed, place, (at) => {
    const isKept = send(at)
    if (touch && isKept && field === clickTarget) showPickerOf(field)
  })
}

/** The `click` that ends a press, and the `dblclick` that ends the second in a row. */
export function relayClick(press: RelayedPress, clickTarget: Element, init: PressInit) {
  const counted = { ...init, detail: press.count }
  sendClick(clickTarget, counted, press)
  if (press.count === 2) relay(clickTarget, new MouseEvent('dblclick', counted))
}

/** Everything a tap sends after its `pointerup`, all to the element under it now. */
export function relayTap(root: HTMLElement, press: RelayedPress, target: Element, init: PressInit, deepestElementAt: HitTest) {
  press.target = target
  if (!press.pointerPrevented) {
    relayMousedown(root, press, init, deepestElementAt)
    relay(target, new MouseEvent('mouseup', { ...init, detail: press.count }))
  }
  relayClick(press, target, init)
  pressText.tell('end', press)
}
