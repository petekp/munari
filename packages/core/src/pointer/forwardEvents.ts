// Input forwarding: map a hit on a 3D surface back into the live DOM subtree
// that the surface's texture is rasterized from.
//
// The pipeline: r3f raycast gives us the intersection UV → we scale that to
// pixel coordinates inside the source element → walk the (real, laid-out)
// subtree with getBoundingClientRect to find the deepest element under the
// point → dispatch synthetic pointer events there and manage focus.
//
// Because the source subtree is REAL DOM parked behind the renderer canvas,
// the browser does the rest for free: :hover/:focus styles repaint into the
// texture, and once an input is focused, native keystrokes type into it with
// no forwarding needed at all (we just stop the canvas from stealing focus).

import {
  DEFAULT_POINTER_SAMPLE,
  type ForwardPointerSample,
  type PointerMirror,
  type RelayedPress,
  clearSeededActive,
  lastPointerPlace,
  mirrorOf,
  refCounted,
} from './pointerMirror'
import { paintStackAt } from './paintStack'
import { relay } from './relay'
import { ACTIVE_ATTR, chainOf, swapChainAttr } from './twins'
import { clearActive, pointerInit, relayMove, relayPair, updateHover } from './hoverMirror'
import {
  beginSurfaceDrag,
  clearPointerState,
  endSurfaceDrag,
  flushPendingClears,
  inSurfaceDrag,
  notePointerAt,
} from './surfaceDrag'
import { focusableFrom, holdFocusAgainstRealMousedown } from './pressDefaults'
import { takePressCount } from './pressCount'
import { relayClick, relayMousedown, relayTap } from './pressMouse'
import { loadPressText, tellPressText } from './pressText'
import { placePickersBy, releasePickerKey, standForPickerKey, type DrawnCentreOf } from './selectPicker'
import { keepTap } from './tapClick'

/**
 * Deepest descendant of `root` that accepts the pointer at (x, y) — or null,
 * when nothing there does.
 *
 * `pointer-events` is honoured for the same reason the browser honours it: a
 * Surface is a slab of glass, and it is clear everywhere its DOM declined to
 * paint. A floating layer is the worked example — a full-size container
 * standing in front of its panel, `pointer-events: none`, holding a popover
 * that sets `auto`. Without this, the slab caught every ray the moment it went
 * live and the panel behind it went dead (see Surface.Mesh's
 * `pointerEvents="content"`).
 *
 * `none` is not a wall: a descendant may set `auto` and be hittable inside a
 * transparent ancestor — that is precisely the portal-container idiom. So the
 * walk descends through transparent elements and only refuses to *land* on
 * them.
 *
 * Note this reads the *computed* value, which is inherited. The parking canvas
 * is `pointer-events: none`, so createDomTextureSource re-roots the cascade on
 * the source element; without that every element here would read as clear.
 */
export function deepestElementAt(root: Element, x: number, y: number): Element | null {
  // The browser's own hit test first: document.elementsFromPoint returns the
  // real paint-order stack — z-index and stacking contexts resolved, with
  // pointer-events, visibility and zero-size handled natively — and it DOES
  // see parked canvas-fallback subtrees (measured, Chrome 150). The geometric
  // walk below can only see DOM order, which paint order is allowed to
  // contradict: measured — a sonner toast (z 999999999, FIRST
  // child of the chrome layer) painted above the dialog overlay (z 50, later
  // sibling), and the walk handed the pointer to the overlay underneath the
  // visible toast. Every parked source is hit-tested at the viewport origin,
  // so the stack holds elements of every overlapping source — filtering to
  // `root` keeps our own subtree's order intact.
  //
  // The browser can only answer inside the visual viewport (elementsFromPoint
  // clamps), and a layoutless environment answers with nothing useful — both
  // fall through to the walk. When the stack is real but holds nothing of
  // this root, the walk agrees by construction (nothing hittable paints
  // there), so falling through is also the null verdict, just derived twice.
  if ('elementsFromPoint' in root.ownerDocument) {
    const stack = paintStackAt(root, x, y)
    if (stack.length > 0) {
      for (const el of stack) if (root.contains(el)) return el
      return null
    }
  }
  let best: Element | null = null
  const walk = (node: Element) => {
    const r = node.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) return
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return
    // Later siblings win ties, as in paint order; depth wins over breadth.
    if (getComputedStyle(node).pointerEvents !== 'none') best = node
    for (const child of Array.from(node.children)) walk(child)
  }
  walk(root)
  return best
}

// ---- focus modality mirroring -------------------------------------------
//
// `:focus-visible` is not a state, it is a *verdict*: the browser decides
// whether the focus that just landed deserves a visible ring, and it decides
// by asking how the user last interacted — keyboard shows the ring, pointer
// does not (unless the element takes keyboard input, which always earns it).
// The heuristic is fed exclusively by TRUSTED events. Everything the
// forwarder dispatches is synthetic, so the browser never hears our pointer
// story, and any script focus that follows a forwarded click — our own fixup
// below, or a library's autofocus (Radix FocusScope focuses the first
// tabbable of every popover it opens) — is judged as if the user had been
// tabbing. Measured 2026-08-01: every pointer-opened popover materialized a
// focus ring a real page would not show, and with shadcn's `transition-all`
// on the button, paid ~18 paints of ring fade during its entrance transition.
//
// Same doctrine as the boundary protocol below: the forwarder is the only
// thing that knows the pointer's real story, so whatever it declines to say,
// nothing downstream can reconstruct. It mirrors the verdict the browser
// would have reached onto `data-pointer-focus`, and the consumer's
// `focus-visible` variant excludes it:
//
//   @custom-variant focus-visible (&:focus-visible:not([data-pointer-focus]));
//
// Keyboard is tracked from real keydowns (which ARE trusted and also reach
// the heuristic — that direction was never broken) so a Tab after a click
// re-earns the ring on the next focus, exactly as on a page.

const POINTER_FOCUS_ATTR = 'data-pointer-focus'

/**
 * The browser's own carve-out: an element that supports keyboard input shows
 * its focus ring however focus arrived — click into a text field and the ring
 * is correct, not noise. Only button-like things get stamped.
 */
function ringSuppressible(el: Element): boolean {
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return false
  if (el instanceof HTMLElement && el.isContentEditable) return false
  if (el instanceof HTMLInputElement) {
    return ['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image'].includes(el.type)
  }
  return true
}

/** What the user last did, as far as any parked subtree can know. Starts as
 * 'keyboard' because that is the browser's posture before any interaction —
 * an autofocus on a freshly loaded page shows its ring. */
let modality: 'pointer' | 'keyboard' = 'keyboard'

const isModifier = (key: string) =>
  key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta'

const onModalityKeydown = (e: KeyboardEvent) => {
  // Voice stance: trusted by vocabulary — the library relays no
  // keyboard (typing through a surface is real focus and real keys),
  // so every keydown heard here is the user's.
  // Modifier chords are how pointer users invoke shortcuts mid-gesture; the
  // browser's heuristic ignores them and so do we.
  if (isModifier(e.key)) return
  modality = 'keyboard'
  standForPickerKey(e)
}
const onModalityFocusIn = (e: FocusEvent) => {
  const el = e.target
  if (!(el instanceof HTMLElement)) return
  if (modality === 'pointer' && ringSuppressible(el)) {
    el.setAttribute(POINTER_FOCUS_ATTR, '')
  } else {
    el.removeAttribute(POINTER_FOCUS_ATTR)
  }
}
const onModalityFocusOut = (e: FocusEvent) => {
  const el = e.target
  if (el instanceof HTMLElement) el.removeAttribute(POINTER_FOCUS_ATTR)
  releasePickerKey()
}

const listenForFocus = refCounted(() => {
  const listening = new AbortController()
  const { signal } = listening
  document.addEventListener('keydown', onModalityKeydown, { capture: true, signal })
  document.addEventListener('keyup', releasePickerKey, { capture: true, signal })
  // `focus` comes before `focusin`, and the capture phase runs before any
  // handler inside the page, so those handlers find the mark already set.
  document.addEventListener('focus', onModalityFocusIn, { capture: true, signal })
  document.addEventListener('focusout', onModalityFocusOut, { signal })
  return () => {
    listening.abort()
    releasePickerKey()
  }
})

/**
 * Follow the user's keys and focus until the returned function runs.
 * `drawnCentreOf` says where the caller draws an element's centre, in client
 * px, so a key opens a parked select's picker there. Without it the picker
 * opens at the parked place.
 */
export function trackFocusModality(drawnCentreOf?: DrawnCentreOf): () => void {
  const stopListening = listenForFocus()
  const stopPlacing = drawnCentreOf && placePickersBy(drawnCentreOf)
  return () => {
    stopPlacing?.()
    stopListening()
  }
}

/**
 * Declare that the user's last interaction was a pointer press, for a route
 * that does not dispatch through `forwardPointer`.
 *
 * The native route's press IS trusted, so the browser reaches the right
 * `:focus-visible` verdict on its own — but nothing else in the document
 * tells this mirror, and `data-pointer-focus` would then be absent after a
 * native click and present after a relayed one. A scene that reads the twin
 * directly (rather than through the `:focus-visible` exclusion variant) would
 * see two different stories for the same press.
 */
export function notePointerModality(): void {
  modality = 'pointer'
}

export interface ForwardResult {
  target: Element
  focused: boolean
}

/**
 * Cancel unwinds a press without a click. The element that heard the down
 * hears the cancel even when the ray has since left it, so `mirror.active`
 * wins over whatever is under the pointer now.
 */
function forwardCancel(
  root: HTMLElement,
  mirror: PointerMirror,
  pointer: ForwardPointerSample,
  target: Element | null,
  x: number,
  y: number,
): ForwardResult | null {
  const cancelTarget = mirror.active?.target ?? target
  if (cancelTarget) {
    relay(cancelTarget, new PointerEvent('pointercancel', pointerInit(pointer, x, y)))
  }
  clearActive(root, mirror)
  endSurfaceDrag(pointer.pointerId)
  flushPendingClears()
  return cancelTarget ? { target: cancelTarget, focused: false } : null
}

/**
 * The mouse events a real pointer sends around a release. A mouse ends the
 * press it began. A touch sends both once it lifts, only for a tap. One that
 * landed during a scroll leaves them to `keepRealTap`. A prevented `pointerdown`
 * sends neither.
 */
function relayMouseRelease(
  root: HTMLElement,
  press: RelayedPress | null,
  target: Element,
  init: PointerEventInit & MouseEventInit,
  tapped: boolean,
) {
  if (press?.pointerPrevented) return
  if (press?.touch) {
    if (!tapped) return
    relayMousedown(root, press, init, deepestElementAt)
  }
  relay(target, new MouseEvent('mouseup', { ...init, detail: press?.count }))
}

function forwardRelease(
  root: HTMLElement,
  mirror: PointerMirror,
  target: Element,
  init: PointerEventInit & MouseEventInit,
  pointer: ForwardPointerSample,
): boolean {
  const press = mirror.active
  if (press) modality = 'pointer'
  if (press?.place) press.place = lastPointerPlace() ?? press.place
  endSurfaceDrag(pointer.pointerId)
  relay(target, new PointerEvent('pointerup', init))
  const clicksNow = press?.button === 0 && pointer.button === 0 && !press.awaitsClick
  const clickTarget = clicksNow
    ? chainOf(root, target).find((element) => element.contains(press.target))
    : undefined
  relayMouseRelease(root, press, target, init, clickTarget !== undefined)
  if (press && clickTarget) relayClick(press, clickTarget, init)
  clearActive(root, mirror)
  // Departures deferred during the drag unwind now — the order a real
  // capture ends in: the up reaches its target first, then the boundary
  // events fire.
  flushPendingClears()
  return press !== null && focusableFrom(press.target) === document.activeElement
}

/**
 * Leaves the mouse events of a touch that landed during a scroll to the browser's
 * own click, because the browser drops a tap that only stops the scroll. The
 * content is hit-tested again when that comes, as Chrome does for a tap. Only a
 * press a real pointer made gets one: a script that calls `forwardPointer`, or
 * dispatches its events on the canvas, has its click sent at the release.
 */
function keepRealTap(root: HTMLElement, press: RelayedPress | null, pointer: ForwardPointerSample, u: number, v: number) {
  if (!press?.awaitsClick || press.button !== 0 || pointer.button !== 0) return
  keepTap({
    pointerId: pointer.pointerId,
    root,
    place: press.place,
    send: () => {
      const { x, y } = pointIn(root, u, v)
      const target = deepestElementAt(root, x, y)
      if (!target) return
      modality = 'pointer'
      relayTap(root, press, target, pointerInit(pointer, x, y), deepestElementAt)
    },
  })
}

function pressOn(target: Element, { pointerId, button, pointerType }: ForwardPointerSample): RelayedPress {
  const realCount = takePressCount(pointerId)
  const touch = pointerType === 'touch'
  return {
    target,
    pointerId,
    button,
    count: realCount ?? 1,
    place: realCount === null ? null : lastPointerPlace(),
    touch,
    awaitsClick: realCount !== null && lastPointerPlace()?.touchedDuringScroll === true,
    pointerPrevented: false,
    mousedownPrevented: false,
    // Read before the handlers: a select enabled during the press stays shut.
    enabledSelect: target.closest('select:not(:disabled)') !== null,
  }
}

/** The down of a press: its events, and the focus and caret its `mousedown` moves. */
function forwardDown(
  root: HTMLElement,
  press: RelayedPress,
  init: PointerEventInit & MouseEventInit,
) {
  holdFocusAgainstRealMousedown()
  press.pointerPrevented = !relay(press.target, new PointerEvent('pointerdown', init))
  if (press.pointerPrevented || press.touch) return
  relayMousedown(root, press, init, deepestElementAt)
}

/**
 * A press keeps hearing its pointer off the content, as an element holding
 * pointer capture does on the page: its moves and its release go to the
 * pressed element, which stays hovered until the release. The release clicks
 * nothing, because a click needs the release over the press. Returns null for
 * a down, and when no press of this pointer is open on an element that still
 * accepts it.
 */
function forwardHeld(
  root: HTMLElement,
  mirror: PointerMirror,
  pointer: ForwardPointerSample,
  kind: 'down' | 'move' | 'up',
  x: number,
  y: number,
): ForwardResult | null {
  if (kind === 'down') return null
  const held = mirror.active?.pointerId === pointer.pointerId ? mirror.active.target : null
  if (!held || !root.contains(held) || getComputedStyle(held).pointerEvents === 'none') return null
  const init = pointerInit(pointer, x, y)
  if (kind === 'move') {
    relayPair(held, 'move', init)
    tellPressText('move', mirror.active, init)
    return { target: held, focused: false }
  }
  endSurfaceDrag(pointer.pointerId)
  relay(held, new PointerEvent('pointerup', init))
  // A release off the content clicks nothing, so it is no tap.
  relayMouseRelease(root, mirror.active, held, init, false)
  clearActive(root, mirror)
  clearPointerState(root)
  flushPendingClears()
  return { target: held, focused: false }
}

function pointIn(root: HTMLElement, u: number, v: number) {
  const rect = root.getBoundingClientRect()
  return { x: rect.left + u * rect.width, y: rect.top + (1 - v) * rect.height }
}

/**
 * Forward a pointer interaction to the DOM subtree rooted at `root`.
 * (u, v) are texture coordinates: u ∈ [0,1] left→right, v ∈ [0,1] bottom→top
 * (GL convention — we flip v internally to DOM's top-down y).
 */
export function forwardPointer(
  root: HTMLElement,
  u: number,
  v: number,
  kind: 'down' | 'up' | 'move' | 'cancel',
  sample?: ForwardPointerSample,
): ForwardResult | null {
  const pointer = sample ?? {
    ...DEFAULT_POINTER_SAMPLE,
    buttons: kind === 'down' ? 1 : 0,
    pressure: kind === 'down' ? 0.5 : 0,
  }
  // A held-button move that did not begin on any surface is a FOREIGN
  // capture — OrbitControls orbiting from empty space, a text selection
  // sweeping across the canvas, a drag that started in another window — and
  // capture semantics are silence: no boundary events, no hover, no position
  // reports, until the button comes up. This is the same rule pointed
  // the other way. The measured cost of speaking anyway (2026-08-02):
  // OrbitControls holds a document-level pointermove listener for
  // exactly the duration of its drag and does raw clientX/Y delta
  // math on whatever arrives, so one panel-edge crossing mid-orbit
  // fed it a departure burst at (−16,−16), poisoned its rotate
  // anchor, and the next real 10px hand move moved the controlled view.
  // The r3f 'up' side needs no gate here — Surface's
  // pressedRef already refuses a release it never saw the press for.
  if (kind === 'move' && pointer.buttons === 0 && endSurfaceDrag(pointer.pointerId)) {
    flushPendingClears()
  }
  if (
    kind === 'move' &&
    pointer.buttons !== 0 &&
    !inSurfaceDrag(pointer.pointerId)
  )
    return null
  const { x, y } = pointIn(root, u, v)
  const target = deepestElementAt(root, x, y)
  const mirror = mirrorOf(root)
  // One pointer presses the content at a time, and it hears no other until then.
  if (mirror.active && mirror.active.pointerId !== pointer.pointerId) return null
  mirror.sample = pointer
  if (kind === 'cancel') return forwardCancel(root, mirror, pointer, target, x, y)
  // Nothing here accepts the pointer — the ray passed through clear glass.
  // A held press still hears it. Otherwise, whatever this surface was
  // hovering, it is not hovering it now.
  if (!target) {
    const held = forwardHeld(root, mirror, pointer, kind, x, y)
    if (held) return held
    if (kind === 'up') return forwardCancel(root, mirror, pointer, null, x, y)
    clearPointerState(root)
    return null
  }
  loadPressText()
  mirror.at = { x, y }
  notePointerAt(root, x, y)
  // The pointer is back before the departure finished sending — call it off,
  // or we would announce the pointer is gone while it is demonstrably here.
  if (mirror.away) {
    cancelAnimationFrame(mirror.away)
    mirror.away = 0
  }

  const init = pointerInit(pointer, x, y)

  let focused = false
  if (kind === 'move') {
    relayMove(root, target, mirror, init)
  } else if (kind === 'down') {
    // The press is the interaction the modality mirror cares about — declared
    // BEFORE dispatch, because a consumer may focus synchronously from its
    // pointerdown handler and the verdict must already be in.
    modality = 'pointer'
    beginSurfaceDrag(pointer.pointerId)
    // Real browsers hover before they press — a down with no prior move
    // (surface just appeared under the cursor) still hovers correctly.
    updateHover(root, target, init)
    clearSeededActive(root)
    swapChainAttr(root, null, target, ACTIVE_ATTR)
    mirror.active = pressOn(target, pointer)
    forwardDown(root, mirror.active, init)
  } else {
    const press = mirror.active
    focused = forwardRelease(root, mirror, target, init, pointer)
    keepRealTap(root, press, pointer, u, v)
  }

  return { target, focused }
}
