// Slider press — the value a relayed press sets on an `<input type="range">`.
//
// The law: a press moves a slider as the same press on the page does in Chrome.
// Browsers ignore an untrusted press on a slider, so the relay sets the value
// itself. A mouse press beside the thumb brings the thumb to the pointer, and one
// on the thumb does nothing until the first move. A finger brings the thumb to it
// at contact. Each new value sends `input`. The end of the press sends one
// `change` if the value differs from the one it began with, also after a cancel.
//
// No script can read a thumb's size, so this uses that of Chrome's own thumb.
// With another size the value is exact in the middle and at both ends, and the
// thumb's centre stands up to (size - 16) / 2 px from the pointer near the ends.
//
// Ownership: forwardEvents.ts, pressMouse.ts and hoverMirror.ts report presses
// through pressCode.ts, which loads this module. touchAction.ts in the React package keeps
// the page still under the finger.
//
// The relay comes in as an argument, as in textPlacement.ts.

import type { RelayedPress } from './pointerMirror'

type Relay = typeof import('./relay').relay

const THUMB_PX = 16

interface HeldSlider {
  readonly slider: HTMLInputElement
  readonly valueBefore: string
  readonly relay: Relay
}

const held = new WeakMap<RelayedPress, HeldSlider>()

const numberOr = (text: string, fallback: number) => {
  const number = parseFloat(text)
  return Number.isFinite(number) ? number : fallback
}

const between = (low: number, high: number, value: number) => Math.min(high, Math.max(low, value))

function rangeOf(slider: HTMLInputElement) {
  const min = numberOr(slider.min, 0)
  return { min, max: Math.max(min, numberOr(slider.max, 100)) }
}

/**
 * Where a client point is along the slider's track, and how far the thumb's
 * centre can go on it, in px from the thumb's place at the smallest value. Null
 * when the thumb has no room to move.
 */
function placeOnTrack({ slider, relay }: HeldSlider, clientX: number, clientY: number) {
  // The browser works out an event's offset through every transform around its target.
  const probe = new PointerEvent('munari:place', { clientX, clientY, view: window })
  relay(slider, probe)
  const style = getComputedStyle(slider)
  // An event's offset counts CSS `zoom`, and a client size does not.
  const zoom = slider.currentCSSZoom ?? 1
  const isVertical = /^(vertical|sideways)/.test(style.writingMode)
  const [offset, size, before, after] = isVertical
    ? [probe.offsetY / zoom, slider.clientHeight, style.paddingTop, style.paddingBottom]
    : [probe.offsetX / zoom, slider.clientWidth, style.paddingLeft, style.paddingRight]
  const start = numberOr(before, 0)
  const travel = size - start - numberOr(after, 0) - THUMB_PX
  if (travel <= 0) return null
  const at = between(0, travel, offset - start - THUMB_PX / 2)
  const startsAtEnd = (style.direction === 'rtl') !== (style.writingMode === 'sideways-lr')
  return { travel, at: startsAtEnd ? travel - at : at }
}

function setValue({ slider, relay }: HeldSlider, value: number) {
  const before = slider.value
  // React replaces the element's own setter, and hears only a value set past it.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(slider, String(value))
  if (slider.value !== before) relay(slider, new Event('input', { bubbles: true, composed: true }))
}

function moveTo(hold: HeldSlider, clientX: number, clientY: number, keepsUnderThumb: boolean) {
  const place = placeOnTrack(hold, clientX, clientY)
  if (!place) return
  const { min, max } = rangeOf(hold.slider)
  const thumbAt = max === min ? 0 : ((numberOr(hold.slider.value, min) - min) / (max - min)) * place.travel
  const isOnThumb = Math.abs(place.at - thumbAt) <= THUMB_PX / 2
  if (keepsUnderThumb && isOnThumb) return
  setValue(hold, min + (place.at / place.travel) * (max - min))
}

function end(press: RelayedPress) {
  const hold = held.get(press)
  if (!hold) return
  held.delete(press)
  if (hold.slider.value !== hold.valueBefore) hold.relay(hold.slider, new Event('change', { bubbles: true }))
}

/** Follows a primary press on a slider through its down, its moves and its end. Only the down needs `relay`. */
export function followPress(kind: 'down' | 'move' | 'end', press: RelayedPress, { clientX = 0, clientY = 0, buttons = 0 }: MouseEventInit = {}, relay?: Relay) {
  if (kind === 'end') return end(press)
  const slider = press.target
  if (!(slider instanceof HTMLInputElement)) return
  if (slider.matches(':disabled')) return end(press)
  if (kind === 'down' && relay) {
    const hold = { slider, valueBefore: slider.value, relay }
    held.set(press, hold)
    moveTo(hold, clientX, clientY, !press.touch)
    return
  }
  const hold = held.get(press)
  const isLeftHeld = (buttons & 1) !== 0
  if (hold && isLeftHeld) moveTo(hold, clientX, clientY, false)
}
