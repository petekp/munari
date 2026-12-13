// Page hold — what a binding writes on page content while the scene draws
// it instead, marked so that a copy of an enclosing element can read the
// page as the reader sees it without the hold.
//
// The law: a hold hides the content (visibility, and display when the
// layout reflows around it), makes it fully transparent, makes it inert and
// removes it from the accessibility tree, and names what it hid in
// HELD_PAGE_ATTRIBUTE. Transparency hides a descendant that sets its own
// `visibility: visible`, which visibility alone leaves showing, and leaves
// the element's box as IntersectionObserver sees it. It writes visibility,
// display and opacity !important, so an author's !important
// rule cannot show the content. A hold and a release each finish the
// transitions their own writes start (holdTransitions.ts). Each owner holds and
// releases on its own; the content stays held while any owner holds it.
// The last release puts back what the element had before the hold: each
// inline visibility, display, opacity, inert and aria-hidden the hold
// replaced, unless something else wrote that property during the hold, and
// focus on the element it moved focus off, with the same focus-visible
// state. A page write is told from the hold's own by priority for inline
// styles, since the hold alone writes them !important, and by a mutation
// record for inert and aria-hidden, which the page can write with the
// hold's exact value.
// A content hold whose owner passes a stopMotion keeps the content's motion
// stopped while any such owner holds it, so an ElementSurface's element lands
// where the scene's copy showed it (decisions.md #125). The owner brings the
// motion code, which only a page whose Surface lifts loads.
// Lifting holds shows the held content as it was before the hold for one
// synchronous read, so no frame sees them lifted. A follower can tell the
// hold's own writes from the page's (isPageHoldWrite, pageHoldWriting), so
// holding an element does not rebuild its copy.
//
// The faults: a copy of an element containing a held element showed that
// element hidden, missing the page by 10,560 to 43,552 px at DPR 1 and 2
// (probe:element-capture, nested-outer with the inner element held,
// 2026-12-12). A hold that only ever held the library's own page slot
// released by clearing all four properties, which would have erased a
// developer's own inline visibility, inert or aria-hidden once an
// ElementSurface held their element (decisions.md #124). A paragraph styled `visibility: visible` inside
// a held form stayed on the page while the scene moved the form's copy away,
// and a React render that wrote the hold's own aria-hidden during the hold
// lost it at the release (element capture stage 4, 2026-12-12). Hiding that
// paragraph with `clip-path: inset(50%)` instead moved residency: Chrome's
// IntersectionObserver applies a target's own clip-path, so a held 400 px
// box intersected as its centre point (ratio 0.5 to 0, Chrome 159, m2,
// 2026-12-13), and gate:gpu-scroll-sync's window mode thrashed on reversal.
//
// A box hold (setPageBoxHeld) is for the one element a Surface adds to the
// page, which holds both the page slot and the dock that parks the capture
// host. It hides the element's own paint, and with the layout its box
// (display: contents), but writes neither opacity, inert nor aria-hidden: no
// descendant can undo those, and the dock's host shows the scene's content
// and takes its input. The slot beside the dock takes the full hold, and
// surfaceHold.ts holds the two together (decisions.md #128).
//
// Ownership: an exclusive ElementSurface's element, and each binding's page
// slot and Surface element, hold through setSurfaceHeld (surfaceHold.ts);
// elementCopy.ts lifts holds while it reads
// and elementCopyFollow.ts ignores what a hold writes.

import { blurSettled, HOLD_TRANSITIONS, settleBeforePaint, settleTransitions, takeBlurFinished } from './holdTransitions'

export const HELD_PAGE_ATTRIBUTE = 'data-munari-held'

/** Whoever holds an element: compared by identity, so one owner's release leaves another's hold. */
export type PageHoldOwner = WeakKey

/** What one owner asks of its hold. */
export interface PageHoldOptions {
  /** Also take the element out of layout. */
  readonly hideLayout?: boolean
  /**
   * Stops the motion in the content and returns what runs it on again
   * (`stopMotionAt` in motionHold.ts). A content hold calls it when the
   * first owner that passes one holds, and calls what it returned when the
   * last such owner lets go.
   */
  readonly stopMotion?: () => () => void
}

interface OwnerChoice {
  readonly hideLayout: boolean
  readonly stopMotion: (() => () => void) | null
}

/** A content hold hides the element and everything in it; a box hold hides only the element's own box. */
type HoldKind = 'content' | 'box'

const HOLD_ATTRIBUTES = ['style', 'inert', 'aria-hidden', HELD_PAGE_ATTRIBUTE] as const
/** The priority of every inline property a hold writes; a page write of one is told apart by it. */
const HELD_PRIORITY = 'important'
/** An opacity that leaves nothing of the element's painting, its descendants' included. */
const HIDDEN_OPACITY = '0'
/** What each kind of hold writes inline while it holds, by property. */
const HELD_PAINT = {
  content: [['visibility', 'hidden'], ['opacity', HIDDEN_OPACITY]],
  box: [['visibility', 'hidden']],
} as const satisfies Record<HoldKind, ReadonlyArray<readonly [string, string]>>
/** The display a hold writes while an owner hides the layout: a box hold keeps its children's boxes. */
const HELD_DISPLAY = { content: 'none', box: 'contents' } as const satisfies Record<HoldKind, string>
/** The properties whose transitions a hold, a release or a lift start, and so finish. */
const BOTH_KINDS = 'An element is held either as a box (the Surface element of setSurfaceHeld) or as content (setPageHeld), not both.'

interface InlineProperty {
  readonly value: string
  readonly priority: string
}

interface HoldRecord {
  /**
   * The author's inline value of each property the hold writes. Display is
   * read again each time the layout choice turns to hidden, so a page write
   * made while it showed is kept.
   */
  readonly inline: Map<string, InlineProperty>
  /** Each owner holding the element, and what it asks. */
  readonly owners: Map<PageHoldOwner, OwnerChoice>
}

/** A box hold writes visibility and display only. */
interface HeldBox extends HoldRecord {
  readonly kind: 'box'
}

/** What a content hold replaced on one element beyond its inline paint, put back at the last release. */
interface HeldContent extends HoldRecord {
  readonly kind: 'content'
  readonly inert: boolean
  readonly ariaHidden: string | null
  /** The element inside the held one that had focus, and whether it showed a focus ring. */
  readonly focus: { readonly element: HTMLElement; readonly visible: boolean } | null
  /** Records the page's own writes of inert and aria-hidden during the hold. */
  readonly pageWrites: MutationObserver
  /** inert and aria-hidden, once the page wrote them during the hold: the release leaves them as written. */
  readonly pageWrote: Set<string>
  /** Runs on the motion an owner's `stopMotion` stopped; null while none is stopped. */
  resumeMotion: (() => void) | null
}

type HeldElement = HeldBox | HeldContent

const holds = new WeakMap<HTMLElement, HeldElement>()
/** The owner whose hold is blurring each element, until the blur returns; a release in a focusout listener takes it out. */
const blurring = new WeakMap<HTMLElement, Set<PageHoldOwner>>()
/** The hold attributes' values as the last hold, release or lift left them, per element. */
const written = new WeakMap<Element, Map<string, string | null>>()
let writing = 0

const inlineOf = (element: HTMLElement, name: string): InlineProperty =>
  ({ value: element.style.getPropertyValue(name), priority: element.style.getPropertyPriority(name) })

/** Puts back the author's inline `name` if it still holds the hold's own write; true when it did. */
function restoreInline(element: HTMLElement, name: string, saved: InlineProperty | undefined, heldValue: string): boolean {
  if (element.style.getPropertyValue(name) !== heldValue || element.style.getPropertyPriority(name) !== HELD_PRIORITY) return false
  if (saved?.value) element.style.setProperty(name, saved.value, saved.priority)
  else element.style.removeProperty(name)
  return true
}

function hidesLayout(hold: HeldElement): boolean {
  for (const choice of hold.owners.values()) if (choice.hideLayout) return true
  return false
}

/** The first owner's `stopMotion`; null when no owner passes one. */
function motionStop(hold: HeldContent): (() => () => void) | null {
  for (const choice of hold.owners.values()) if (choice.stopMotion) return choice.stopMotion
  return null
}

/** Stops or runs on the content's motion as the owners now ask. */
function syncMotion(hold: HeldElement): void {
  if (hold.kind !== 'content') return
  const stop = motionStop(hold)
  if (stop && !hold.resumeMotion) hold.resumeMotion = stop()
  else if (!stop && hold.resumeMotion) {
    hold.resumeMotion()
    hold.resumeMotion = null
  }
}

/** Each inline property the hold writes as its owners now ask, with the value it writes. */
function heldWrites(hold: HeldElement): ReadonlyArray<readonly [string, string]> {
  const paint = HELD_PAINT[hold.kind]
  return hidesLayout(hold) ? [...paint, ['display', HELD_DISPLAY[hold.kind]]] : paint
}

function remember(element: HTMLElement): void {
  written.set(element, new Map(HOLD_ATTRIBUTES.map(name => [name, element.getAttribute(name)])))
}

/** Records what the hold wrote and finishes the transitions it started. */
function settle(element: HTMLElement): void {
  remember(element)
  settleTransitions(element)
}

function writeInline(element: HTMLElement, writes: ReadonlyArray<readonly [string, string]>): void {
  for (const [name, value] of writes) element.style.setProperty(name, value, HELD_PRIORITY)
}

/** Joins or leaves a known hold: display, the attribute and the motion follow what the owners ask. */
function reown(element: HTMLElement, hold: HeldElement, owner: PageHoldOwner, choice: OwnerChoice | null): void {
  const hid = hidesLayout(hold)
  if (choice === null) hold.owners.delete(owner)
  else hold.owners.set(owner, choice)
  syncMotion(hold)
  const hides = hidesLayout(hold)
  if (hides === hid) return
  if (hides) {
    hold.inline.set('display', inlineOf(element, 'display'))
    element.style.setProperty('display', HELD_DISPLAY[hold.kind], HELD_PRIORITY)
  } else restoreInline(element, 'display', hold.inline.get('display'), HELD_DISPLAY[hold.kind])
  element.setAttribute(HELD_PAGE_ATTRIBUTE, hides ? 'layout' : 'paint')
  settle(element)
}

function focusedInside(element: HTMLElement): HTMLElement | null {
  const focused = element.ownerDocument.activeElement
  return focused instanceof HTMLElement && element.contains(focused) ? focused : null
}

/** Starts a content hold's record, blurring what it hides first; null when a focusout listener settled the hold itself. */
function heldContent(element: HTMLElement, owner: PageHoldOwner, choice: OwnerChoice): HeldContent | null {
  const focused = focusedInside(element)
  const focus = focused ? { element: focused, visible: focused.matches(':focus-visible') } : null
  // Blurred here rather than by inert's focus fixup, which runs at the next
  // style update and would reach a follower as the page's own focusout. It
  // runs before the element's state is read, so what a focusout listener
  // writes is the page's, and kept.
  if (focused) {
    const holding = new Set([owner])
    blurring.set(element, holding)
    try {
      blurSettled(element, focused)
    } finally {
      blurring.delete(element)
    }
    // A focusout listener released this hold before it took the element.
    if (!holding.has(owner)) return null
  }
  // A focusout listener that held the element itself made this hold a second owner's.
  if (holds.has(element)) {
    hold(element, 'content', owner, choice)
    return null
  }
  const pageWrote = new Set<string>()
  return {
    kind: 'content',
    inline: new Map(),
    owners: new Map([[owner, choice]]),
    inert: element.inert,
    ariaHidden: element.getAttribute('aria-hidden'),
    focus,
    pageWrites: new MutationObserver(records => {
      for (const record of records) if (record.attributeName) pageWrote.add(record.attributeName)
    }),
    pageWrote,
    resumeMotion: null,
  }
}

function hold(element: HTMLElement, kind: HoldKind, owner: PageHoldOwner, choice: OwnerChoice): void {
  const known = holds.get(element)
  if (known) {
    if (known.kind !== kind) throw new Error(BOTH_KINDS)
    reown(element, known, owner, choice)
    return
  }
  const state: HeldElement | null = kind === 'box'
    ? { kind, inline: new Map(), owners: new Map([[owner, choice]]) }
    : heldContent(element, owner, choice)
  if (!state) return
  const writes = heldWrites(state)
  for (const [name] of writes) state.inline.set(name, inlineOf(element, name))
  holds.set(element, state)
  writeInline(element, writes)
  if (state.kind === 'content') {
    element.inert = true
    element.setAttribute('aria-hidden', 'true')
  }
  element.setAttribute(HELD_PAGE_ATTRIBUTE, choice.hideLayout ? 'layout' : 'paint')
  settle(element)
  syncMotion(state)
  // Observed from here on, so the hold's own writes above are not the page's.
  if (state.kind === 'content') state.pageWrites.observe(element, { attributes: true, attributeFilter: ['inert', 'aria-hidden'] })
}

/** Puts back inert and aria-hidden unless the page wrote them during the hold, then focus if it is free. */
function releaseContent(element: HTMLElement, state: HeldContent): void {
  state.resumeMotion?.()
  for (const record of state.pageWrites.takeRecords()) if (record.attributeName) state.pageWrote.add(record.attributeName)
  state.pageWrites.disconnect()
  if (element.inert && !state.pageWrote.has('inert')) element.inert = state.inert
  if (element.getAttribute('aria-hidden') === 'true' && !state.pageWrote.has('aria-hidden')) {
    if (state.ariaHidden === null) element.removeAttribute('aria-hidden')
    else element.setAttribute('aria-hidden', state.ariaHidden)
  }
}

function restoreFocus(element: HTMLElement, state: HeldContent): void {
  const focus = state.focus
  const active = element.ownerDocument.activeElement
  const focusIsFree = active === null || active === element.ownerDocument.body
  if (focus && focusIsFree && focus.element.isConnected && element.contains(focus.element)) {
    // TypeScript's FocusOptions does not list focusVisible yet; Chrome reads it.
    const options: FocusOptions & { readonly focusVisible: boolean } = { preventScroll: true, focusVisible: focus.visible }
    focus.element.focus(options)
  }
}

function release(element: HTMLElement, kind: HoldKind, owner: PageHoldOwner): void {
  if (blurring.get(element)?.delete(owner)) return
  const state = holds.get(element)
  if (!state?.owners.has(owner)) return
  if (state.kind !== kind) throw new Error(BOTH_KINDS)
  if (state.owners.size > 1) {
    reown(element, state, owner, null)
    return
  }
  const writes = heldWrites(state)
  holds.delete(element)
  for (const [name, value] of writes) restoreInline(element, name, state.inline.get(name), value)
  if (state.kind === 'content') releaseContent(element, state)
  element.removeAttribute(HELD_PAGE_ATTRIBUTE)
  settle(element)
  if (state.kind === 'content') restoreFocus(element, state)
}

/** Runs `write` as a hold's own write, so pageHoldWriting answers true during it. */
function asHoldWrite(write: () => void): void {
  writing += 1
  try {
    write()
  } finally {
    writing -= 1
  }
}

/**
 * Hold or release `element` for `owner`. `hideLayout` also takes it out of
 * layout (display: none). Releasing for an owner that does not hold it
 * changes nothing.
 */
export function setPageHeld(element: HTMLElement, owner: PageHoldOwner, held: boolean, options: PageHoldOptions = {}): void {
  asHoldWrite(() => held ? hold(element, 'content', owner, choiceOf(options)) : release(element, 'content', owner))
}

/**
 * Hold or release the box of `element` for `owner`: its own paint, and with
 * `hideLayout` its box (display: contents). Writes neither opacity, inert
 * nor aria-hidden, so hold the page content inside it with setPageHeld.
 */
export function setPageBoxHeld(element: HTMLElement, owner: PageHoldOwner, held: boolean, hideLayout = false): void {
  asHoldWrite(() => held ? hold(element, 'box', owner, { hideLayout, stopMotion: null }) : release(element, 'box', owner))
}

const choiceOf = (options: PageHoldOptions): OwnerChoice => ({ hideLayout: options.hideLayout ?? false, stopMotion: options.stopMotion ?? null })

/** True while a hold or release is writing, for events it dispatches synchronously (the blur of what it hides). */
export function pageHoldWriting(): boolean {
  return writing > 0
}

/** Whether `record` is a hold, release or lift writing its own attributes, rather than the page changing them. */
export function isPageHoldWrite(record: MutationRecord): boolean {
  if (record.type !== 'attributes' || !record.attributeName || !(record.target instanceof Element)) return false
  const values = written.get(record.target)
  return values !== undefined && values.has(record.attributeName) &&
    values.get(record.attributeName) === record.target.getAttribute(record.attributeName)
}

/**
 * Whether `event` reports a transition a hold started: visibility inside a
 * held element, display or opacity on one, or one its blur started and
 * finished. A hold and each lift's put-back start one on content that
 * transitions those properties, and finishing it still dispatches its events,
 * so a listener that rebuilt on them would lift again and never settle.
 */
export function isPageHoldTransition(event: Event): boolean {
  if (!('propertyName' in event) || !(event.target instanceof Element)) return false
  const property = String(event.propertyName)
  if (takeBlurFinished(event.target, property, event.type)) return true
  if (property === 'visibility') return isUnderPageHold(event.target)
  return HOLD_TRANSITIONS.has(property) && event.target.hasAttribute(HELD_PAGE_ATTRIBUTE)
}

/**
 * True when a hold hides `element`: a content hold on it or an ancestor, or a
 * box hold on the element itself. A box hold's descendants show the scene's
 * content, so it does not cover them.
 */
export function isUnderPageHold(element: Element): boolean {
  for (let at = element.closest(`[${HELD_PAGE_ATTRIBUTE}]`); at; at = at.parentElement?.closest(`[${HELD_PAGE_ATTRIBUTE}]`) ?? null) {
    const box = at instanceof HTMLElement && holds.get(at)?.kind === 'box'
    if (!box || at === element) return true
  }
  return false
}

/** Run `read` with every hold on `root` and inside it lifted, and put them back before returning. */
export function withPageHoldsLifted<T>(root: Element, read: () => T): T {
  const held: HTMLElement[] = []
  if (root instanceof HTMLElement && holds.has(root)) held.push(root)
  for (const element of root.querySelectorAll<HTMLElement>(`[${HELD_PAGE_ATTRIBUTE}]`)) if (holds.has(element)) held.push(element)
  if (!held.length) return read()
  const lifted: Array<{ readonly element: HTMLElement; readonly writes: Array<readonly [string, string]> }> = []
  for (const element of held) {
    const state = holds.get(element)
    if (!state) continue
    const writes = heldWrites(state).filter(([name, value]) => restoreInline(element, name, state.inline.get(name), value))
    if (writes.length) lifted.push({ element, writes })
  }
  try {
    for (const { element } of lifted) settleTransitions(element)
    return read()
  } finally {
    for (const { element, writes } of lifted) {
      writeInline(element, writes)
      remember(element)
      settleBeforePaint(element, (held) => holds.has(held))
    }
  }
}
