// Element copy following — when a kept copy of an element is rebuilt, for
// every binding that draws one (decisions.md #123).
//
// The law: what changes the element's picture from outside it is always
// followed, because it leaves the copy wrong: its size, the document's
// stylesheets, its ancestors' attributes that can reach the picture
// (unseenAttributes.ts), the window's size and font loads.
// So is the user's own state on it (hover, focus, a value, a scroll) and the
// end of a motion. An ancestor's inline style that only places the element or
// composites it (a translate, an opacity) changes where the page shows it,
// not the copy, so it is no more followed than the same motion run by an
// animation. What the element does on its own is followed as the
// binding asks: every mutation and every running animation ('live'), every
// mutation ('mutations'), or only mutations that answer the user's input
// ('input'). What a page hold writes on the element or an ancestor is not
// followed: the copy reads the page without its holds. Focus a hold moves
// off the element is one of those writes: one copy read blurred beside the
// focused copy on show gives the look focus gave it, and each copy built
// while the hold lasts keeps it where the page has not changed it. A blurred
// read only measures, so the binding is asked to admit it only when the page
// changed under it and it lands a copy. A copy on show that a binding turned the next build down for is
// older than the page, so a hold's blur measures nothing against it. One build runs at a
// time; a change during it starts the next one after it. The first build
// starts in a task posted from the page's next animation frame, after that
// frame's size observer step, and counts as asked for until then, so the
// size observer's first report asks for no second build. A build running
// when a hold or its release moves focus is dropped and built again, since
// it would read part of the element at each focus. A copy on show
// is behind from each followed change until a copy whose build started
// after that change is shown. A frame of a running animation is no change:
// an endless one would keep the copy behind for good. Content that changes
// faster than it can be copied keeps its last copy and says so; no frame
// waits for the copy to catch up.
//
// The faults: the root binding held this law inside its React hook, so the
// /gpu ElementSurface would have needed a second copy of it, and the two
// would drift apart. And an animation library writes an ancestor's inline
// transform every frame: measured 2026-12-12 (probe:element-surface-cost,
// M2, Chrome 159, DPR 2), a column translated that way rebuilt the copy on
// 31 of 63 frames and cost the page 2.25 ms a frame on the native engine and
// 5.64 ms on snapDOM, against 0.43 and 0.69 ms for the same motion by WAAPI.
// And the first build started at once, so the size observer's first report,
// which an element with a box gets in the next rendering update, queued a
// second build of the unchanged element. Measured 2026-12-14 (lag snapdom
// @2x, m2 headless Chrome, DPR 2): a 1,800-cell grid built twice in 20 of 20
// traced runs, the second build took 1.3–2.5 s and its snapDOM capture was
// one 1.5–1.8 s task. copyBehind rose 1.8–1.9 s after the first change in 6
// of 53 runs; in the two traced, that task held the frames. And
// copyBehind rose only when the page changed between a build's slices, so a
// change before a build or during its last slice left it false while the
// scene drew the old copy: measured 2026-12-21 (gate:stress-page's element
// section, M2, Chrome 159), after one color change all 8 ElementSurfaces drew
// the old color for 150–170 ms and none reported behind. And (2026-12-15,
// m2 headless Chrome, gate:gpu's turned-down cases) a hold blurring a refused
// ElementSurface's element measured the focus look against a copy a placement
// refusal had left behind the page, and the Surface took that blurred read
// for a build: after a renderer loss its refusal stood until the next change.
//
// And the copy code was imported inside each build, so a failed download was
// tried again only at the next change of the element. Until it loads no build
// starts, and its arrival builds.
//
// Ownership: this module decides when to build. elementCopy.ts builds, and
// each binding places the copy it is handed.

import { controlsUnchangedSince, createInputWindow, hasRunningMotion, isPageHoldTransition, isUnderPageHold, isPageHoldWrite, lazyModule, pageHoldWriting, withoutRestoredWrites, withoutUnseenAttributes } from '@munari/core'
import { FOREIGN_CAPTURE_SELECTOR } from './elementCopyContract'
import type { CopyLooks, ElementCopy, FocusLook } from './elementCopy'
import { parseDeclarations } from './styleDeclarations'

const COPY_CODE_FAILURE = 'the element copy code could not load, so an ElementSurface keeps its element on the page.'
const copyCode = lazyModule(() => import('./elementCopy'), COPY_CODE_FAILURE)

export type ElementCopyFollowing = 'live' | 'mutations' | 'input'

export interface ElementCopyFollowOptions {
  readonly exclude?: string
  /** What the element does on its own that is followed; read at each change. */
  readonly following: () => ElementCopyFollowing
  /** Whether a copy may be built now: asked before a build, and before a blurred read the page changed under lands its copy. A build it turns down waits for the next change. */
  readonly admit?: () => boolean
  readonly onCopy: (copied: ElementCopy) => void
  /** A build that failed, with the copy module, so the error's class can be read; null when that module could not load, which lazyModule.ts has reported. */
  readonly onFailure: (error: Error, copying: typeof import('./elementCopy') | null) => void
  /** Whether the copy on show is older than the element: true from a followed change until a copy built after it is shown. */
  readonly onBehind?: (behind: boolean) => void
}

export interface ElementCopyFollow {
  /** Rebuild the copy at the next frame. */
  refresh(): void
  stop(): void
}

const foreign = (target: EventTarget | Node | null) =>
  target instanceof Element ? target.closest(FOREIGN_CAPTURE_SELECTOR) !== null : false
// What changes the element's picture without mutating it: the user's own
// state on it (hover, focus, a value, a scroll) and the ends of motion.
const EVENTS = ['input', 'change', 'pointerover', 'pointerout', 'pointerdown', 'pointerup', 'focusin', 'focusout', 'scroll', 'load', 'transitionend', 'animationend', 'animationstart', 'transitionrun']
// Inline properties of an ancestor that move or composite the element
// without restyling anything in it: none is inherited, and none changes a
// box size, which percentages and container queries in the element read. A
// value that crosses none (or opacity crossing 1) is a different change: it
// makes the ancestor a containing block for fixed and absolute descendants,
// or a stacking context that isolates their blending, so it rebuilds.
const PLACEMENT_PROPERTIES = new Set(['translate', 'rotate', 'scale', 'transform', 'transform-origin', 'filter', 'opacity'])

/**
 * Focus a page hold took off the element. The copy on show was read focused;
 * one read blurred at the same page gives the look focus gave it, and each
 * copy built while the hold lasts keeps that look.
 */
interface HeldFocus {
  readonly focused: CopyLooks
  look: FocusLook | null
  /** The page changed before the blurred read finished, so the two reads differ by more than focus. */
  changed: boolean
}

function establishesContext(name: string, value: string | undefined): boolean {
  if (value === undefined || name === 'transform-origin') return false
  if (name === 'opacity') return (value.endsWith('%') ? Number.parseFloat(value) / 100 : Number.parseFloat(value)) < 1
  return value !== 'none'
}

/** Whether an ancestor's `style` attribute changed only in placement properties, none of them crossing none. */
function placementOnly(before: string | null, after: string | null): boolean {
  const old = parseDeclarations(before ?? '')
  const next = parseDeclarations(after ?? '')
  for (const name of new Set([...old.keys(), ...next.keys()])) {
    const was = old.get(name), now = next.get(name)
    if (was === now) continue
    if (!PLACEMENT_PROPERTIES.has(name) || establishesContext(name, was) !== establishesContext(name, now)) return false
  }
  return true
}

export function followElementCopy(element: HTMLElement, options: ElementCopyFollowOptions): ElementCopyFollow {
  const { exclude, following, admit, onCopy, onFailure, onBehind } = options
  let frame = 0
  let alive = true
  let building: AbortController | null = null
  /** Whether the running build is the blurred read, which no copy needs once focus is back. */
  let buildingBlurred = false
  let again = false
  let shown: ElementCopy | null = null
  let heldFocus: HeldFocus | null = null
  let readingBlurred = false
  /** Whether the binding turned down a build since the copy on show, which is older than the page then. */
  let turnedDown = false
  let behind = false
  /** Whether a followed page change arrived since the latest build started reading. */
  let changedSinceRead = false
  const setBehind = (next: boolean) => {
    if (behind === next) return
    behind = next
    onBehind?.(next)
  }
  /** A page change the copy follows: the copy on show is older than the element until a copy built after it is shown. */
  const followedChange = () => {
    changedSinceRead = true
    if (shown) setBehind(true)
    schedule()
  }
  // Focus is still off the element only while a hold covers it and nothing else took focus.
  const focusStillHeld = () => isUnderPageHold(element) &&
    (document.activeElement === null || document.activeElement === document.body)
  /** True when `blurred` measured the look focus gave the element; false when the page changed first. */
  const measureFocusLook = (copying: typeof import('./elementCopy'), blurred: ElementCopy) => {
    if (!heldFocus || heldFocus.changed) {
      heldFocus = null
      return false
    }
    heldFocus.look = copying.focusLookBetween(heldFocus.focused, blurred.looks)
    return true
  }
  /** Whether the next build is the blurred read, and else the look it keeps. */
  const nextRead = () => {
    if (heldFocus && (heldFocus.changed || !focusStillHeld())) heldFocus = null
    // A page that changed since the copy on show is a copy to show, not a measurement.
    const blurredRead = readingBlurred && heldFocus !== null
    readingBlurred = false
    return { blurredRead, focusLook: blurredRead ? null : heldFocus?.look ?? null }
  }
  const show = (copied: ElementCopy) => {
    shown = copied
    turnedDown = false
    onCopy(copied)
    setBehind(changedSinceRead)
    // A running animation is the element moving on its own: followed
    // frame by frame only when live, without counting as a change, since an
    // endless one would keep the copy behind for good; its end is an event.
    if (changedSinceRead || (following() === 'live' && hasRunningMotion(element))) schedule()
  }
  const admitted = () => {
    if (!admit || admit()) return true
    turnedDown = true
    return false
  }
  const codeSettled = () => { if (!frame) void update() }
  const update = async () => {
    frame = 0
    if (!alive) return
    if (building) { again = true; return }
    const copying = copyCode(codeSettled)
    if (!copying) {
      if (copyCode.failed()) {
        setBehind(false)
        onFailure(new Error(`munari: ${COPY_CODE_FAILURE}`), null)
      }
      return
    }
    const { blurredRead, focusLook } = nextRead()
    if (!blurredRead && !admitted()) return
    const build = new AbortController()
    building = build
    changedSinceRead = false
    buildingBlurred = blurredRead
    const dropped = () => !alive || build.signal.aborted
    try {
      // A blurred read shows nothing, so its restarts leave the copy on show as current as it was.
      const copied = await copying.buildElementCopy(element, { exclude, signal: build.signal, focusLook, recordLooks: blurredRead, onRestart: blurredRead ? undefined : () => { changedSinceRead = false } })
      // Aborted after its last slice: a focus move made what it read stale.
      if (dropped()) return
      // The copy on show already has the focused look; a blurred read only measures it.
      if (blurredRead && measureFocusLook(copying, copied)) return
      if (blurredRead && !admitted()) return
      if (building === build) building = null
      show(copied)
    } catch (cause) {
      if (!dropped()) {
        setBehind(false)
        onFailure(cause instanceof Error ? cause : new Error(String(cause)), copying)
      }
    } finally {
      if (building === build) building = null
      if (again && alive) { again = false; schedule() }
    }
  }
  const schedule = () => { if (alive && !frame) frame = requestAnimationFrame(() => void update()) }
  const changed = () => {
    if (heldFocus && !heldFocus.look) heldFocus.changed = true
    followedChange()
  }
  /**
   * A hold blurred the element or a release focused it again. A build
   * running across the move would read its first slices at one focus and
   * the rest at the other, a state the page never had, and its copy would
   * show until the next build: it is dropped and built again.
   */
  const holdMovedFocus = (blurred: boolean) => {
    // Only a copy current at the blur was read at the page the blurred read sees.
    const current = shown !== null && !turnedDown && !frame && !building
    if (building) {
      building.abort()
      again ||= blurred || !buildingBlurred
    }
    heldFocus = blurred && shown && current ? { focused: shown.looks, look: null, changed: false } : null
    readingBlurred = heldFocus !== null
    if (readingBlurred) schedule()
  }
  const onEvent = (event: Event) => {
    if (foreign(event.target)) return
    if (pageHoldWriting()) {
      if (event.type === 'focusout' || event.type === 'focusin') holdMovedFocus(event.type === 'focusout')
      return
    }
    if (!isPageHoldTransition(event)) changed()
  }
  const resize = new ResizeObserver(changed)
  const subscriptions = new AbortController()
  resize.observe(element)
  const input = createInputWindow(() => performance.now())
  const stopHearing = input.hear(element, { ignore: foreign })
  let controlsUnchanged = controlsUnchangedSince(element)
  const mutations = new MutationObserver(records => {
    const changes = withoutRestoredWrites(withoutUnseenAttributes(records, element, controlsUnchanged, exclude), controlsUnchanged)
    controlsUnchanged = controlsUnchangedSince(element)
    const pageChanged = changes.some(record => {
      if (isPageHoldWrite(record)) return false
      const target = record.target instanceof Element ? record.target : record.target.parentElement
      return !foreign(target)
    })
    if (!pageChanged) return
    if (heldFocus && !heldFocus.look) heldFocus.changed = true
    if (following() === 'input' && !input.isOpen()) return
    followedChange()
  })
  mutations.observe(element, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true })
  const styles = new MutationObserver(records => {
    if (!withoutRestoredWrites(records).every(isPageHoldWrite)) changed()
  })
  styles.observe(document.head, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true })
  const ancestors = new MutationObserver(records => {
    if (withoutRestoredWrites(withoutUnseenAttributes(records, element, () => true, exclude)).some(record => !isPageHoldWrite(record) && (record.attributeName !== 'style' || !(record.target instanceof Element)
      || !placementOnly(record.oldValue, record.target.getAttribute('style'))))) changed()
  })
  for (let parent = element.parentElement; parent; parent = parent.parentElement) ancestors.observe(parent, { attributes: true, attributeOldValue: true })
  for (const event of EVENTS) element.addEventListener(event, onEvent, { capture: true, signal: subscriptions.signal })
  window.addEventListener('resize', changed, { signal: subscriptions.signal })
  document.fonts?.addEventListener('loadingdone', changed, { signal: subscriptions.signal })
  // A task posted from a frame callback runs after that frame's size observer step.
  frame = requestAnimationFrame(() => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      channel.port1.close()
      void update()
    }
    channel.port2.postMessage(null)
  })
  return {
    refresh: changed,
    stop() {
      alive = false
      building?.abort()
      cancelAnimationFrame(frame)
      resize.disconnect()
      mutations.disconnect()
      styles.disconnect()
      ancestors.disconnect()
      subscriptions.abort()
      stopHearing()
    },
  }
}
