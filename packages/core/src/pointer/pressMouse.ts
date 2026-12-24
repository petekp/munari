// Press mouse events — the `mousedown`, `mouseup`, `click` and `dblclick` of a
// relayed press, and the focus, caret and select picker that come with them.
//
// The law: a mouse sends them as its button moves. A touch sends all of them
// once it has lifted, and only for a tap (decisions.md #139).
//
// Ownership: forwardEvents.ts relays the pointer events and says when these go
// out. tapClick.ts keeps a tap until the browser's own click arrives.
// pressDefaults.ts does what the browser does by itself.

import type { RelayedPress } from './pointerMirror'
import { clickFocusingLabel, focusPressed } from './pressDefaults'
import { tellPressText } from './pressText'
import { relay } from './relay'
import { openSelectPicker } from './selectPicker'

type PressInit = PointerEventInit & MouseEventInit
type HitTest = (root: Element, x: number, y: number) => Element | null

export function relayMousedown(root: HTMLElement, press: RelayedPress, init: PressInit, deepestElementAt: HitTest) {
  press.mousedownPrevented = !relay(press.target, new MouseEvent('mousedown', { ...init, detail: press.count }))
  if (press.mousedownPrevented) return
  focusPressed(press.target)
  if (press.button !== 0) return
  tellPressText('down', press, init, { root, focused: document.activeElement, relay, deepestElementAt })
  openPressedSelect(press, init)
}

/** The default action of `mousedown` on a select. A script's press opens none: nothing says where the user sees the select. */
function openPressedSelect(press: RelayedPress, init: PressInit) {
  const select = press.target.closest('select')
  const opens = press.enabledSelect && select?.matches(':disabled') === false
  if (!select || !press.place || !opens) return
  openSelectPicker(select, { x: init.clientX ?? 0, y: init.clientY ?? 0 }, press.place)
}

/** The `click` that ends a press, and the `dblclick` that ends the second in a row. */
export function relayClick(press: RelayedPress, clickTarget: Element, init: PressInit) {
  const counted = { ...init, detail: press.count }
  const click = new MouseEvent('click', counted)
  clickFocusingLabel(clickTarget, () => relay(clickTarget, click))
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
  tellPressText('end', press)
}
