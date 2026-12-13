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
// visibility and display transitions their own writes start: held
// `transition: all` content would stay visible for the transition's
// length, and released content would stay hidden until its clock moved. Each owner holds and
// releases on its own; the content stays held while any owner holds it.
// The last release puts back what the element had before the hold: each
// inline visibility, display, opacity, inert and aria-hidden the hold
// replaced, unless something else wrote that property during the hold, and
// focus on the element it moved focus off, with the same focus-visible
// state. A page write is told from the hold's own by priority for inline
// styles, since the hold alone writes them !important, and by a mutation
// record for inert and aria-hidden, which the page can write with the
// hold's exact value.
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
// ElementSurface held their element (decisions.md #124). A release that
// left its transition running kept a landed `transition: all 1s` form
// computing hidden, and a click just after landing missed it (gate:gpu,
// hosted CI, 2026-12-12). A paragraph styled `visibility: visible` inside
// a held form stayed on the page while the scene moved the form's copy away,
// and a React render that wrote the hold's own aria-hidden during the hold
// lost it at the release (element capture stage 4, 2026-12-12). Hiding that
// paragraph with `clip-path: inset(50%)` instead moved residency: Chrome's
// IntersectionObserver applies a target's own clip-path, so a held 400 px
// box intersected as its centre point (ratio 0.5 to 0, Chrome 159, m2,
// 2026-12-13), and gate:gpu-scroll-sync's window mode thrashed on reversal.
//
// A box hold (setPageBoxHeld, pageBoxHold.ts) is for the one element a
// Surface adds to the page, which holds both the page slot and the dock that
// parks the capture host. It hides the element's own paint, and with the
// layout its box (display: contents), but writes neither opacity, inert nor
// aria-hidden: no descendant can undo those, and the dock's host shows the
// scene's content and takes its input. The slot beside the dock takes the
// full hold (decisions.md #128).
//
// Ownership: the root binding's page slot (SurfacePageBinding.tsx), the /gpu
// page slot (surfaceDom.ts) and an exclusive ElementSurface's element hold
// through setPageHeld, and each binding's Surface element through
// setPageBoxHeld; elementCopy.ts lifts holds while it reads and
// elementCopyFollow.ts ignores what a hold writes.

export const HELD_PAGE_ATTRIBUTE = 'data-munari-held'

/** Whoever holds an element: compared by identity, so one owner's release leaves another's hold. */
export type PageHoldOwner = WeakKey

const HOLD_ATTRIBUTES = ['style', 'inert', 'aria-hidden', HELD_PAGE_ATTRIBUTE] as const
/** The inline properties a hold writes !important; a page write of one is told apart by its priority. */
export const HELD_PRIORITY = 'important'
/** An opacity that leaves nothing of the element's painting, its descendants' included. */
const HIDDEN_OPACITY = '0'
/** The properties whose transitions a hold, a release or a lift start, and so finish. */
const HOLD_TRANSITIONS = new Set(['visibility', 'display', 'opacity'])

interface InlineProperty {
  readonly value: string
  readonly priority: string
}

/** What a hold replaced on one element, put back at the last release. */
export interface HeldElement {
  readonly visibility: InlineProperty
  /** Read again each time the layout choice turns to hidden, so a page write made while it showed is kept. */
  display: InlineProperty
  readonly opacity: InlineProperty
  readonly inert: boolean
  readonly ariaHidden: string | null
  /** The element inside the held one that had focus, and whether it showed a focus ring. */
  readonly focus: { readonly element: HTMLElement; readonly visible: boolean } | null
  /** Each owner holding the element, and whether it takes the element out of layout. */
  readonly owners: Map<PageHoldOwner, boolean>
  /** Records the page's own writes of inert and aria-hidden during the hold. */
  readonly pageWrites: MutationObserver
  /** inert and aria-hidden, once the page wrote them during the hold: the release leaves them as written. */
  readonly pageWrote: Set<string>
  /** A box hold (pageBoxHold.ts), which writes visibility and display only. */
  readonly box: boolean
}

export const holds = new WeakMap<HTMLElement, HeldElement>()
export const BOTH_KINDS = 'An element is held either as a box (setPageBoxHeld) or as content (setPageHeld), not both.'
/** The owner whose hold is blurring each element, until the blur returns; a release in a focusout listener takes it out. */
const blurring = new WeakMap<HTMLElement, Set<PageHoldOwner>>()
/** The hold attributes' values as the last hold, release or lift left them, per element. */
const written = new WeakMap<Element, Map<string, string | null>>()
let writing = 0
/** Lifted elements whose put-back hold may start a transition at the next style update. */
const unsettled = new Set<HTMLElement>()
let settleScheduled = false

export const inlineOf = (element: HTMLElement, name: string): InlineProperty =>
  ({ value: element.style.getPropertyValue(name), priority: element.style.getPropertyPriority(name) })

/** Puts back the author's inline `name` if it still holds the hold's own write; true when it did. */
export function restoreInline(element: HTMLElement, name: string, saved: InlineProperty, heldValue: string): boolean {
  if (element.style.getPropertyValue(name) !== heldValue || element.style.getPropertyPriority(name) !== HELD_PRIORITY) return false
  if (saved.value) element.style.setProperty(name, saved.value, saved.priority)
  else element.style.removeProperty(name)
  return true
}

export const hidesLayout = (hold: HeldElement) => [...hold.owners.values()].some(Boolean)
/** The display a hold that hides the layout writes: a box hold keeps its children's boxes. */
export const heldDisplay = (hold: HeldElement) => hold.box ? 'contents' : 'none'

/**
 * Ends the transitions the hold's own writes start, so they show their end
 * value now: visibility in `element` and its subtree, since it inherits,
 * and display and opacity on `element` alone, since neither does and a
 * descendant's own transition of either is the page's.
 */
export function settleTransitions(element: HTMLElement): void {
  for (const animation of element.getAnimations({ subtree: true })) {
    if (!('transitionProperty' in animation)) continue
    const property = String(animation.transitionProperty)
    const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null
    if (property === 'visibility' || (HOLD_TRANSITIONS.has(property) && target === element)) animation.finish()
  }
}

/**
 * A lift's read updated style with the content shown, so putting the hold
 * back starts a transition at the next style update. That update runs before
 * the frame paints, and finishing there costs no style update of its own.
 */
function settleBeforePaint(element: HTMLElement): void {
  unsettled.add(element)
  if (settleScheduled) return
  settleScheduled = true
  requestAnimationFrame(() => {
    settleScheduled = false
    for (const held of unsettled) if (holds.has(held)) settleTransitions(held)
    unsettled.clear()
  })
}

export function remember(element: HTMLElement): void {
  written.set(element, new Map(HOLD_ATTRIBUTES.map(name => [name, element.getAttribute(name)])))
}

function writeHeldPaint(element: HTMLElement): void {
  element.style.setProperty('visibility', 'hidden', HELD_PRIORITY)
  element.style.setProperty('opacity', HIDDEN_OPACITY, HELD_PRIORITY)
}

/** Writes or gives back display as the owners' layout choice now asks; true when it changed. */
export function writeHeldLayout(element: HTMLElement, hold: HeldElement, hidden: boolean): boolean {
  if (hidesLayout(hold) === hidden) return false
  if (hidesLayout(hold)) {
    hold.display = inlineOf(element, 'display')
    element.style.setProperty('display', heldDisplay(hold), HELD_PRIORITY)
  } else restoreInline(element, 'display', hold.display, heldDisplay(hold))
  return true
}

function focusedInside(element: HTMLElement): HTMLElement | null {
  const focused = element.ownerDocument.activeElement
  return focused instanceof HTMLElement && element.contains(focused) ? focused : null
}

/** The transitions a hold's blur started and finished, by target, until each reports its end. */
const finishedByHold = new WeakMap<Element, Set<string>>()

/**
 * Blurs `focused` and finishes the transitions the blur started in
 * `element`, so a copy read during the hold sees where the blurred page
 * settles rather than a frame of the way there.
 */
function blurSettled(element: HTMLElement, focused: HTMLElement): void {
  const running = new Set(element.getAnimations({ subtree: true }))
  focused.blur()
  for (const animation of element.getAnimations({ subtree: true })) {
    if (running.has(animation) || !('transitionProperty' in animation)) continue
    const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null
    if (target) {
      const finished = finishedByHold.get(target) ?? new Set<string>()
      finished.add(String(animation.transitionProperty))
      finishedByHold.set(target, finished)
    }
    animation.finish()
  }
}

function hold(element: HTMLElement, owner: PageHoldOwner, hideLayout: boolean): void {
  const known = holds.get(element)
  if (known?.box) throw new Error(BOTH_KINDS)
  if (known) {
    const hidden = hidesLayout(known)
    known.owners.set(owner, hideLayout)
    if (!writeHeldLayout(element, known, hidden)) return
    remember(element)
    settleTransitions(element)
    return
  }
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
    if (!holding.has(owner)) return
  }
  // A focusout listener that held the element itself made this hold a second owner's.
  if (holds.has(element)) return hold(element, owner, hideLayout)
  const pageWrote = new Set<string>()
  const state: HeldElement = {
    visibility: inlineOf(element, 'visibility'),
    display: inlineOf(element, 'display'),
    opacity: inlineOf(element, 'opacity'),
    inert: element.inert,
    ariaHidden: element.getAttribute('aria-hidden'),
    focus,
    owners: new Map([[owner, hideLayout]]),
    pageWrites: new MutationObserver(records => {
      for (const record of records) if (record.attributeName) pageWrote.add(record.attributeName)
    }),
    pageWrote,
    box: false,
  }
  holds.set(element, state)
  writeHeldPaint(element)
  if (hideLayout) element.style.setProperty('display', 'none', HELD_PRIORITY)
  element.inert = true
  element.setAttribute('aria-hidden', 'true')
  element.setAttribute(HELD_PAGE_ATTRIBUTE, hideLayout ? 'layout' : 'paint')
  remember(element)
  settleTransitions(element)
  // Observed from here on, so the hold's own writes above are not the page's.
  state.pageWrites.observe(element, { attributes: true, attributeFilter: ['inert', 'aria-hidden'] })
}

function release(element: HTMLElement, owner: PageHoldOwner): void {
  if (blurring.get(element)?.delete(owner)) return
  const state = holds.get(element)
  if (!state || !state.owners.has(owner)) return
  const hidden = hidesLayout(state)
  state.owners.delete(owner)
  if (state.owners.size) {
    if (!writeHeldLayout(element, state, hidden)) return
    element.setAttribute(HELD_PAGE_ATTRIBUTE, hidesLayout(state) ? 'layout' : 'paint')
    remember(element)
    settleTransitions(element)
    return
  }
  holds.delete(element)
  for (const record of state.pageWrites.takeRecords()) if (record.attributeName) state.pageWrote.add(record.attributeName)
  state.pageWrites.disconnect()
  restoreInline(element, 'visibility', state.visibility, 'hidden')
  restoreInline(element, 'display', state.display, 'none')
  restoreInline(element, 'opacity', state.opacity, HIDDEN_OPACITY)
  if (element.inert && !state.pageWrote.has('inert')) element.inert = state.inert
  if (element.getAttribute('aria-hidden') === 'true' && !state.pageWrote.has('aria-hidden')) {
    if (state.ariaHidden === null) element.removeAttribute('aria-hidden')
    else element.setAttribute('aria-hidden', state.ariaHidden)
  }
  element.removeAttribute(HELD_PAGE_ATTRIBUTE)
  remember(element)
  settleTransitions(element)
  const focus = state.focus
  const active = element.ownerDocument.activeElement
  const focusIsFree = active === null || active === element.ownerDocument.body
  if (focus && focusIsFree && focus.element.isConnected && element.contains(focus.element)) {
    // TypeScript's FocusOptions does not list focusVisible yet; Chrome reads it.
    const options: FocusOptions & { readonly focusVisible: boolean } = { preventScroll: true, focusVisible: focus.visible }
    focus.element.focus(options)
  }
}

/**
 * Hold or release `element` for `owner`. `hideLayout` also takes it out of
 * layout (display: none). Releasing for an owner that does not hold it
 * changes nothing.
 */
export function setPageHeld(element: HTMLElement, owner: PageHoldOwner, held: boolean, hideLayout = false): void {
  writing += 1
  try {
    if (held) hold(element, owner, hideLayout)
    else release(element, owner)
  } finally {
    writing -= 1
  }
}

/** Runs `write` as a hold's own write, so pageHoldWriting answers true during it. */
export function asHoldWrite(write: () => void): void {
  writing += 1
  try {
    write()
  } finally {
    writing -= 1
  }
}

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
  const finished = finishedByHold.get(event.target)
  if (finished?.has(property)) {
    if (event.type === 'transitionend' || event.type === 'transitioncancel') finished.delete(property)
    return true
  }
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
    const box = at instanceof HTMLElement && holds.get(at)?.box === true
    if (!box || at === element) return true
  }
  return false
}

/** Run `read` with every hold on `root` and inside it lifted, and put them back before returning. */
export function withPageHoldsLifted<T>(root: Element, read: () => T): T {
  const held: Array<[HTMLElement, HeldElement]> = []
  const collect = (element: HTMLElement) => {
    const state = holds.get(element)
    if (state) held.push([element, state])
  }
  if (root instanceof HTMLElement) collect(root)
  for (const element of root.querySelectorAll<HTMLElement>(`[${HELD_PAGE_ATTRIBUTE}]`)) collect(element)
  if (!held.length) return read()
  const lifted: Array<{ readonly element: HTMLElement; readonly shown: boolean; readonly placed: boolean; readonly shownOpaque: boolean; readonly display: string }> = []
  for (const [element, state] of held) {
    const shown = restoreInline(element, 'visibility', state.visibility, 'hidden')
    const placed = restoreInline(element, 'display', state.display, heldDisplay(state))
    const shownOpaque = restoreInline(element, 'opacity', state.opacity, HIDDEN_OPACITY)
    if (shown || placed || shownOpaque) lifted.push({ element, shown, placed, shownOpaque, display: heldDisplay(state) })
  }
  try {
    for (const { element } of lifted) settleTransitions(element)
    return read()
  } finally {
    for (const { element, shown, placed, shownOpaque, display } of lifted) {
      if (shown) element.style.setProperty('visibility', 'hidden', HELD_PRIORITY)
      if (placed) element.style.setProperty('display', display, HELD_PRIORITY)
      if (shownOpaque) element.style.setProperty('opacity', HIDDEN_OPACITY, HELD_PRIORITY)
      remember(element)
      settleBeforePaint(element)
    }
  }
}
