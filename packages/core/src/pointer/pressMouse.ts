// Press mouse events — the `mousedown`, `mouseup`, `click` and `dblclick` of a
// relayed press, and the focus, caret and select value that come with them.
//
// The law: a mouse sends them as its button moves. A touch sends all of them
// once it has lifted, and only for a tap (decisions.md #139).
//
// Ownership: forwardEvents.ts relays the pointer events and says when these go
// out. tapClick.ts keeps a tap until the browser's own click arrives.
// pressDefaults.ts does what the browser does by itself.

import { type RelayedPress } from './pointerMirror'
import { clickFocusingLabel, focusPressed } from './pressDefaults'
import { tellPressText } from './pressText'
import { relay } from './relay'

type PressInit = PointerEventInit & MouseEventInit
type HitTest = (root: Element, x: number, y: number) => Element | null

export function relayMousedown(root: HTMLElement, press: RelayedPress, init: PressInit, deepestElementAt: HitTest) {
  press.mousedownPrevented = !relay(press.target, new MouseEvent('mousedown', { ...init, detail: press.count }))
  if (press.mousedownPrevented) return
  focusPressed(press.target)
  if (press.button === 0) tellPressText('down', press, init, { root, focused: document.activeElement, relay, deepestElementAt })
}

/** The `click` that ends a press, and the `dblclick` that ends the second in a row. */
export function relayClick(press: RelayedPress, clickTarget: Element, init: PressInit) {
  const counted = { ...init, detail: press.count }
  const click = new MouseEvent('click', counted)
  clickFocusingLabel(clickTarget, () => relay(clickTarget, click))
  if (press.count === 2) relay(clickTarget, new MouseEvent('dblclick', counted))
}

/** Changes a `<select>` that a press clicked. The page opens the picker at the down, so a select disabled then stays shut. */
export function changePressedSelect(press: RelayedPress, clickTarget: Element) {
  const pickerOpens = press.enabledSelect && !press.pointerPrevented && !press.mousedownPrevented
  if (clickTarget instanceof HTMLSelectElement && pickerOpens) nudgeSelect(clickTarget)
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
  changePressedSelect(press, target)
}

/**
 * Checkboxes/radios toggle via real activation behavior on click; synthetic
 * clicks handle them, but selects need help: a synthetic click can't open a
 * native dropdown picker. Instead we cycle the value — good enough to prove
 * state flows; a real library would render its own popover surface.
 */
export function nudgeSelect(el: HTMLSelectElement) {
  if (el.disabled || el.matches(':disabled') || el.options.length === 0) return
  const count = el.options.length
  const current = el.selectedIndex
  for (let offset = 1; offset <= count; offset++) {
    const index = (Math.max(0, current) + offset) % count
    const option = el.options[index]
    if (!option || option.disabled || option.matches(':disabled')) continue
    if (index === current) return
    el.selectedIndex = index
    relay(el, new Event('change', { bubbles: true }))
    return
  }
}
