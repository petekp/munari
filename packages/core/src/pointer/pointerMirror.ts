// Pointer mirror state and page-to-capture twin seeding — shared mirror
// bookkeeping across relayed pointer forwarding and live subtree crossings.
//
// The law: a capture root tracks the hovered chain, active press, and any
// visually seeded `:hover`/`:active` chains without fabricating relayed clicks.
//
// Ownership: `pointerMirror.ts` owns mirror storage, trusted pointer-place
// sampling, and page-to-capture twin seeding; `forwardEvents.ts` dispatches
// relayed events against those mirrors.

import { startsPress } from './lostPress'
import { isLatestPressOver, latestTouchSlid, noteEnd, noteMove, notePress, takePressCount } from './pressCount'
import { createPressLook, type PressLook } from './pressLook'
import { forgetScrolls, isScrollingAt, noteScroll, noteScrollEnd } from './runningScroll'
import { forgetTaps, noteLaterPress, sendTap, stopAnsweredClick } from './tapClick'
import { mouseControls, prepareMouseControl } from './selectPicker'
import { ACTIVE_ATTR, HOVER_ATTR, swapChainAttr, whenActiveEnds } from './twins'

/**
 * One shared document-level install: the first caller installs, the last
 * release tears down, and a release called twice counts once. `install`
 * returns the teardown.
 */
export function refCounted(install: () => () => void): () => () => void {
  let refs = 0
  let teardown: (() => void) | null = null
  return () => {
    if (refs++ === 0) teardown = install()
    let released = false
    return () => {
      if (released) return
      released = true
      if (--refs === 0) {
        teardown?.()
        teardown = null
      }
    }
  }
}

/** An open relayed press. */
export interface RelayedPress {
  target: Element
  pointerId: number
  button: number
  /** How many presses in a row this is. */
  count: number
  /** Where the user's pointer was at the down, then at the release. Null for a script's call of `forwardPointer`. */
  place: PointerPlace | null
  /** A touch sends its mouse events after it lifts. */
  touch: boolean
  /** A real touch that landed during a scroll, whose mouse events wait for the browser's own click. */
  awaitsClick: boolean
  /** A handler prevented `pointerdown`, which withholds the press's mouse events. */
  pointerPrevented: boolean
  /** A handler prevented `mousedown`, which keeps focus and leaves a `<select>` shut. */
  mousedownPrevented: boolean
  /** A `<select>` that was enabled at the down, so the press may open its picker. */
  enabledSelect: boolean
}

export function pressOn(target: Element, { pointerId, button, pointerType }: ForwardPointerSample): RelayedPress {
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

export interface PointerMirror {
  hovered: Element | null
  active: RelayedPress | null
  /** What the relayed press looks like. A tap's look outlives its press. */
  readonly look: PressLook
  /** Visually mirrored page `:active` across capture entry — owns no relayed press or click. */
  seededActive: Element | null
  /** Last forwarded position, in the source subtree's page coordinates. */
  at: { x: number; y: number }
  /** Identity and device data from the latest forwarded native sample. */
  sample: ForwardPointerSample
  /** Pending animation frame for the departure moves; 0 when none. */
  away: number
}

/**
 * The native pointer facts that survive the DOM-to-canvas-to-DOM relay.
 * Passing no sample keeps the historic primary-mouse behavior.
 */
export interface ForwardPointerSample {
  /** Physical gesture coordinates stay fixed when the view under a pointer moves. */
  readonly screenX?: number
  readonly screenY?: number
  readonly pointerId: number
  readonly pointerType: string
  readonly isPrimary: boolean
  readonly button: number
  readonly buttons: number
  readonly pressure: number
  readonly width: number
  readonly height: number
  readonly tiltX: number
  readonly tiltY: number
  readonly twist: number
  readonly altKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  readonly shiftKey: boolean
}

export const DEFAULT_POINTER_SAMPLE: ForwardPointerSample = Object.freeze({
  pointerId: 1,
  pointerType: 'mouse',
  isPrimary: true,
  button: 0,
  buttons: 0,
  pressure: 0,
  width: 1,
  height: 1,
  tiltX: 0,
  tiltY: 0,
  twist: 0,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
})

export const mirrors = new WeakMap<HTMLElement, PointerMirror>()

export const mirrorOf = (root: HTMLElement): PointerMirror => {
  let m = mirrors.get(root)
  if (!m) {
    m = {
      hovered: null,
      active: null,
      look: createPressLook(root),
      seededActive: null,
      at: { x: 0, y: 0 },
      sample: DEFAULT_POINTER_SAMPLE,
      away: 0,
    }
    mirrors.set(root, m)
  }
  return m
}

/**
 * The relay-surviving facts of a native event, as a PLAIN object. A retained
 * PointerEvent spreads to nothing — its properties live on prototype getters
 * — so a sample built by `{...event}` carries `pointerId: undefined`, and
 * forwardPointer's cancel guard then refuses the cancel it was built for.
 * Every sample that will be stored or spread goes through here.
 */
export function pointerSampleOf(e: PointerEvent): ForwardPointerSample {
  return {
    screenX: e.screenX,
    screenY: e.screenY,
    pointerId: e.pointerId,
    pointerType: e.pointerType,
    isPrimary: e.isPrimary,
    button: e.button,
    buttons: e.buttons,
    pressure: e.pressure,
    width: e.width,
    height: e.height,
    tiltX: e.tiltX,
    tiltY: e.tiltY,
    twist: e.twist,
    altKey: e.altKey,
    ctrlKey: e.ctrlKey,
    metaKey: e.metaKey,
    shiftKey: e.shiftKey,
  }
}

/** `sample` with no button held: the pointer as it is when nothing is pressed. */
export function releasedSample(sample: ForwardPointerSample): ForwardPointerSample {
  return { ...sample, button: 0, buttons: 0, pressure: 0 }
}

/** Where the trusted pointer last was, in viewport coordinates. */
export interface PointerPlace {
  readonly x: number
  readonly y: number
  readonly sample: ForwardPointerSample
  /** The last press was a touch that landed during a scroll, so the browser may drop its tap. */
  readonly touchedDuringScroll: boolean
}

let pointerPlace: PointerPlace | null = null
let touchedDuringScroll = false

/**
 * Reference-counted window-capture record of the pointer's last trusted
 * position. It exists for the crossing's arrival burst (decisions.md #33):
 * the flip that gives the canvas input is a protocol event with no pointer
 * event attached, so a presenter re-arming hover under a STILL pointer has
 * no event to read the position from — only this record, written before
 * the flip.
 *
 * On `window`, not `document`: a pointer gate stops the press it claims at
 * document capture, so a tracker that shared that node heard the press only
 * when it was installed first (2026-12-22).
 */
export const trackPointerPlace: () => () => void = refCounted(() => {
  const onPoint = (e: PointerEvent) => {
    if (!e.isTrusted) return
    if (e.type === 'pointerdown') touchedDuringScroll = e.pointerType === 'touch' && isScrollingAt(e)
    pointerPlace = { x: e.clientX, y: e.clientY, sample: pointerSampleOf(e), touchedDuringScroll }
    if (startsPress(e)) {
      noteLaterPress(e)
      notePress(e)
    } else if (e.type === 'pointerup') noteEnd(e)
    else noteMove(e)
  }
  // A pointerout with no relatedTarget is the pointer leaving the
  // document: a place kept past that would re-arm hover on content the
  // pointer is no longer over at all.
  const onOut = (e: PointerEvent) => {
    if (e.isTrusted && e.relatedTarget === null) pointerPlace = null
  }
  // A mouse that never moved since the page loaded is first heard here. The
  // listener is passive, so no scroll waits for it.
  const onWheel = (e: WheelEvent) => {
    if (!e.isTrusted) return
    pointerPlace = { x: e.clientX, y: e.clientY, sample: { ...DEFAULT_POINTER_SAMPLE, buttons: e.buttons }, touchedDuringScroll }
  }
  // A cancel's coordinates are not a place.
  const onCancel = (e: PointerEvent) => {
    if (e.isTrusted) noteEnd(e)
  }
  const listening = new AbortController()
  const options = { capture: true, signal: listening.signal }
  // pointerup included: a lift triggered on release flips the hold with
  // the DOWN as the newest sample otherwise, and its buttons:1 made the
  // arrival burst read a finished press as still open (2026-08-20).
  window.addEventListener('pointermove', onPoint, options)
  window.addEventListener('pointerdown', onPoint, options)
  window.addEventListener('pointerup', onPoint, options)
  window.addEventListener('pointercancel', onCancel, options)
  window.addEventListener('pointerout', onOut, options)
  window.addEventListener('wheel', onWheel, { ...options, passive: true })
  window.addEventListener('scroll', noteScroll, { ...options, passive: true })
  window.addEventListener('scrollend', noteScrollEnd, options)
  window.addEventListener('click', sendTap, options)
  document.addEventListener('click', stopAnsweredClick, options)
  return () => {
    listening.abort()
    forgetTaps()
    forgetScrolls()
    pointerPlace = null
    touchedDuringScroll = false
  }
})

/** The record `trackPointerPlace` keeps; null before any trusted event. */
export function lastPointerPlace(): PointerPlace | null {
  return pointerPlace
}

const seededActiveRoots = new Set<HTMLElement>()
let seededReleaseStop: (() => void) | null = null

export function clearSeededActive(root: HTMLElement): void {
  const m = mirrors.get(root)
  if (m?.seededActive) {
    swapChainAttr(root, m.seededActive, null, ACTIVE_ATTR)
    m.seededActive = null
  }
  seededActiveRoots.delete(root)
  if (seededActiveRoots.size === 0 && seededReleaseStop) {
    seededReleaseStop()
    seededReleaseStop = null
  }
}

function ensureSeededReleaseListeners(doc: Document): void {
  if (seededReleaseStop) return
  const onReleaseAll = (e: Event) => {
    if (!e.isTrusted) return
    for (const root of [...seededActiveRoots]) clearSeededActive(root)
  }
  const listening = new AbortController()
  const { signal } = listening
  doc.addEventListener('pointerup', onReleaseAll, { capture: true, signal })
  doc.addEventListener('pointercancel', onReleaseAll, { capture: true, signal })
  window.addEventListener('pointermove', (e) => { if (latestTouchSlid()) onReleaseAll(e) }, { capture: true, signal })
  window.addEventListener('blur', onReleaseAll, { signal })
  seededReleaseStop = () => listening.abort()
}

function deepestPseudoMatch(root: HTMLElement, pseudo: ':hover' | ':active'): Element | null {
  try {
    const matches = root.querySelectorAll(pseudo)
    return matches.length > 0 ? matches[matches.length - 1]! : root.matches(pseudo) ? root : null
  } catch {
    return null
  }
}

/**
 * Mirror live `:hover` onto `data-hover` right before reparenting `root` into
 * an offscreen capture host so hover styling never drops or restarts CSS
 * transitions across the page-to-capture boundary. Does not seed active press
 * state or dispatch boundary events.
 */
export function seedHoverFromPage(root: HTMLElement): Element | null {
  if (root.querySelector(mouseControls())) void prepareMouseControl()
  const deepest = deepestPseudoMatch(root, ':hover')
  if (!deepest) return null
  const m = mirrorOf(root)
  if (m.away) {
    cancelAnimationFrame(m.away)
    m.away = 0
  }
  const place = lastPointerPlace()
  if (place) {
    m.at = { x: place.x, y: place.y }
    m.sample = place.sample
  }
  swapChainAttr(root, m.hovered, deepest, HOVER_ATTR)
  m.hovered = deepest
  return deepest
}

/**
 * Mirror live `:active` onto `data-active` right before reparenting `root` into
 * capture. Cleared automatically on the next trusted pointer release or blur, or
 * with the page's own `:active` when the press is already over,
 * without touching `mirror.active`, so `forwardRelease` never fires a duplicate click.
 */
export function seedActiveFromPage(root: HTMLElement): Element | null {
  const deepest = deepestPseudoMatch(root, ':active')
  if (!deepest) {
    clearSeededActive(root)
    return null
  }
  const m = mirrorOf(root)
  swapChainAttr(root, m.seededActive, deepest, ACTIVE_ATTR)
  m.seededActive = deepest
  seededActiveRoots.add(root)
  ensureSeededReleaseListeners(root.ownerDocument)
  if (isLatestPressOver()) {
    whenActiveEnds(deepest, () => {
      if (m.seededActive === deepest) clearSeededActive(root)
    })
  }
  return deepest
}

/** Whether `root`'s pointer mirror currently tracks a hovered descendant or self. */
export function hasMirroredHover(root: HTMLElement): boolean {
  return Boolean(mirrors.get(root)?.hovered)
}

/** Whether `root`'s pointer mirror tracks a relayed or seeded active chain. */
export function hasMirroredActive(root: HTMLElement): boolean {
  const m = mirrors.get(root)
  return Boolean(m?.active || m?.seededActive)
}
