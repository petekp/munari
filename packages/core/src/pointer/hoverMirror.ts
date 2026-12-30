// Hover and active mirroring for the relay — the twins it writes and the
// boundary events it dispatches as the relayed pointer moves between parked
// elements.
//
// The law: mirror before dispatch, clear on departure. The browser has
// :hover applied before it fires boundary events, so a handler reading
// [data-hover] must see the new state, not the one being left.
//
// Ownership: twins.ts owns the attribute names and the chain walk, because
// the native route writes the same twins from the browser's own events. This
// module owns when the relay swaps them and what it dispatches;
// forwardEvents.ts decides which element the pointer is on.

import { type ForwardPointerSample, type PointerMirror, type RelayedPress, clearSeededActive, mirrorOf } from './pointerMirror'
import { pressText, tellPressSlider } from './pressCode'
import { relay } from './relay'
import { noteRelayedHover } from './relayedHover'
import { catchPressOn } from './selectPicker'
import { HOVER_ATTR, chainOf, swapChainAttr } from './twins'

export function pointerInit(
  sample: ForwardPointerSample,
  x: number,
  y: number,
): PointerEventInit & MouseEventInit {
  return {
    clientX: x,
    clientY: y,
    screenX: sample.screenX,
    screenY: sample.screenY,
    bubbles: true,
    cancelable: true,
    pointerId: sample.pointerId,
    pointerType: sample.pointerType,
    isPrimary: sample.isPrimary,
    button: sample.button,
    buttons: sample.buttons,
    pressure: sample.pressure,
    width: sample.width,
    height: sample.height,
    tiltX: sample.tiltX,
    tiltY: sample.tiltY,
    twist: sample.twist,
    altKey: sample.altKey,
    ctrlKey: sample.ctrlKey,
    metaKey: sample.metaKey,
    shiftKey: sample.shiftKey,
    view: window,
  }
}

const closePress = (root: HTMLElement, mirror: PointerMirror) => {
  clearSeededActive(root)
  pressText.tell('end', mirror.active)
  tellPressSlider('end', mirror.active)
  mirror.active = null
}

/** The press let go on the content. */
export const releaseActive = (root: HTMLElement, mirror: PointerMirror) => {
  mirror.look.release()
  closePress(root, mirror)
}

/** The press ended without letting go on the content. */
export const clearActive = (root: HTMLElement, mirror: PointerMirror) => {
  mirror.look.end()
  closePress(root, mirror)
}

/** One pointer event and its mouse compatibility twin, pointer first. False when a handler prevented the mouse event. */
export function relayPair(
  target: Element,
  kind: 'out' | 'leave' | 'over' | 'enter' | 'move' | 'down' | 'up',
  init: PointerEventInit & MouseEventInit,
) {
  relay(target, new PointerEvent(`pointer${kind}`, init))
  return relay(target, new MouseEvent(`mouse${kind}`, init))
}

/** A move to `target`, and what it does to the text or the slider that `press` holds. */
export function relayMoveOf(press: RelayedPress | null, target: Element, init: PointerEventInit & MouseEventInit) {
  const isPrevented = !relayPair(target, 'move', init)
  pressText.tell('move', press, init)
  const isKeptFromSlider = isPrevented && !press?.touch && target === press?.target
  if (!isKeptFromSlider) tellPressSlider('move', press, init)
}

/**
 * The boundary-crossing protocol: what a real browser dispatches when the
 * pointer moves off `prev` and onto `next` (either may be null at the edges
 * of the surface).
 *
 * The pair that bubbles and the pair that doesn't say different things, and
 * libraries listen to both:
 *
 * - `pointerout`/`pointerover` bubble, so one dispatch each is the whole
 *   announcement — every ancestor hears "something under me changed".
 * - `pointerleave`/`pointerenter` do NOT bubble. The browser fires one per
 *   element actually crossed and stops at the deepest common ancestor,
 *   because the pointer never left *that*. So they mean "the pointer left
 *   ME", which is a claim only the crossed elements may make.
 *
 * Forwarding only the bubbling pair — which is all this did until 2026-07-31
 * — is why a Radix tooltip opened inside a Surface could never close. It
 * builds its grace area from a native `pointerleave` on the trigger, and
 * only mounts the document listener that closes it once that area exists.
 * No leave, no grace area, no close: the tooltip hung until something else
 * unmounted it.
 *
 * Order matters and is the spec's: out, leave, over, enter — leaves outward
 * from the deepest element, enters inward toward it.
 *
 * The `mouseout`/`mouseleave`/`mouseover`/`mouseenter` twins ARE mirrored,
 * one per pointer event — a real browser fires mouse compatibility events
 * for every pointer boundary crossing, and the first mouse-native consumer
 * (recharts) arrived to collect: React synthesizes
 * `onMouseLeave` from native `mouseout`, so without the twin a chart's
 * tooltip appears on forwarded moves and then never hides — the departure
 * burst was speaking a dialect recharts doesn't listen to.
 */
export function crossBoundary(
  root: HTMLElement,
  prev: Element | null,
  next: Element | null,
  init: PointerEventInit & MouseEventInit,
) {
  if (prev === next) return

  const prevChain = chainOf(root, prev)
  const nextChain = chainOf(root, next)
  const entered = new Set(nextChain)
  const left = new Set(prevChain)

  if (prev) {
    relayPair(prev, 'out', { ...init, bubbles: true, relatedTarget: next })
  }
  for (const el of prevChain) {
    if (entered.has(el)) break // the deepest common ancestor — not left
    relayPair(el, 'leave', { ...init, bubbles: false, relatedTarget: next })
  }

  if (next) {
    relayPair(next, 'over', { ...init, bubbles: true, relatedTarget: prev })
  }
  const entering: Element[] = []
  for (const el of nextChain) {
    if (left.has(el)) break
    entering.push(el)
  }
  for (const el of entering.reverse()) {
    relayPair(el, 'enter', { ...init, bubbles: false, relatedTarget: prev })
  }
}

export function updateHover(
  root: HTMLElement,
  target: Element,
  init: PointerEventInit & MouseEventInit,
) {
  const m = mirrorOf(root)
  noteRelayedHover(root)
  if (m.hovered === target) return
  // Mirror first, dispatch second: the browser has :hover applied before it
  // fires the boundary events, so a handler reading [data-hover] must see the
  // new state, not the one being left.
  swapChainAttr(root, m.hovered, target, HOVER_ATTR)
  crossBoundary(root, m.hovered, target, init)
  m.hovered = target
}

/** A move over `target`: the boundaries it crossed, then the move itself. */
export function relayMove(root: HTMLElement, target: Element, mirror: PointerMirror, init: PointerEventInit & MouseEventInit) {
  updateHover(root, target, init)
  relayMoveOf(mirror.active, target, init)
  catchPressOn(target, mirror)
}

/**
 * The cursor the page would show over the relay's hover target, for the
 * canvas to wear while it hears the pointer — the content's `cursor` is as
 * much of the pointer story as its hover, and the canvas otherwise shows
 * its own default the moment the pixels lift. `auto` is resolved the way
 * the browser would: the I-beam over text-entry content, the arrow
 * otherwise (plain selectable text also gets the arrow — the real rule
 * needs the browser's own hit-test data).
 */
export function surfaceCursorAt(target: Element): string {
  const cursor = getComputedStyle(target).cursor
  if (cursor !== 'auto') return cursor
  return target.closest('input, textarea, [contenteditable]') ? 'text' : 'default'
}

/**
 * Stop a native canvas pointermove from bubbling on to document — the
 * same truth-telling as Surface's pointerdown suppression, extended to
 * hover. Every pointer over a Surface arrives as a native event whose
 * target is the canvas and whose coordinates are screen coordinates; the
 * forwarder retells that move as a synthetic event with the coordinates of
 * what the pointer actually hit. Document-level listeners that reason about
 * move COORDINATES — Radix's tooltip grace tracker is the measured case:
 * `isPointInPolygon(clientX/Y, hull)` against a hull built in parked-source
 * page space — hear the canvas's screen coordinates as "miles outside" and
 * dismiss a tooltip the pointer is demonstrably travelling toward. Both
 * stories must not reach the document; the forwarded one is the true one.
 *
 * Hover moves only (`buttons === 0`): OrbitControls registers document-level
 * move/up listeners for the duration of a drag, and a drag that began on
 * empty space must keep orbiting while the ray crosses a panel. Dismissal
 * still works everywhere — a pointer over empty canvas never reaches a
 * Surface handler, so its native move bubbles untouched and closes what it
 * should close; a pointer leaving a Surface gets the departure burst, whose
 * synthetic moves land provably outside every grace hull.
 */
export function silenceHoverMove(native: PointerEvent) {
  if (native.buttons === 0) native.stopPropagation()
}
