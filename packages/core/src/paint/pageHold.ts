// Page hold — what a binding writes on page content while the scene draws
// it instead, marked so that a copy of an enclosing element can read the
// page as the reader sees it without the hold.
//
// The law: a hold hides the content (visibility, and display when the
// layout reflows around it), makes it inert and removes it from the
// accessibility tree, and names what it hid in HELD_PAGE_ATTRIBUTE. It
// writes visibility and display !important, so an author's !important rule
// cannot show the content. A hold and a release each finish the
// visibility and display transitions their own writes start: held
// `transition: all` content would stay visible for the transition's
// length, and released content would stay hidden until its clock moved. Each owner holds and
// releases on its own; the content stays held while any owner holds it.
// The last release puts back what the element had before the hold: each
// inline visibility, display, inert and aria-hidden the hold replaced,
// unless something else wrote that property during the hold, and focus on
// the element it moved focus off, with the same focus-visible state.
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
// hosted CI, 2026-12-12).
//
// Ownership: the root binding's page slot (SurfacePageBinding.tsx), the /gpu
// page slot (surfaceDom.ts) and an exclusive ElementSurface's element hold
// through setPageHeld; elementCopy.ts lifts holds while it reads and
// elementCopyFollow.ts ignores what a hold writes.

export const HELD_PAGE_ATTRIBUTE = 'data-munari-held'

/** Whoever holds an element: compared by identity, so one owner's release leaves another's hold. */
export type PageHoldOwner = WeakKey

const HOLD_ATTRIBUTES = ['style', 'inert', 'aria-hidden', HELD_PAGE_ATTRIBUTE] as const

interface InlineProperty {
  readonly value: string
  readonly priority: string
}

/** What a hold replaced on one element, put back at the last release. */
interface HeldElement {
  readonly visibility: InlineProperty
  readonly display: InlineProperty
  readonly inert: boolean
  readonly ariaHidden: string | null
  /** The element inside the held one that had focus, and whether it showed a focus ring. */
  readonly focus: { readonly element: HTMLElement; readonly visible: boolean } | null
  /** Each owner holding the element, and whether it takes the element out of layout. */
  readonly owners: Map<PageHoldOwner, boolean>
}

const holds = new WeakMap<HTMLElement, HeldElement>()
/** The hold attributes' values as the last hold, release or lift left them, per element. */
const written = new WeakMap<Element, Map<string, string | null>>()
let writing = 0
/** Lifted elements whose put-back hold may start a transition at the next style update. */
const unsettled = new Set<HTMLElement>()
let settleScheduled = false

const inlineOf = (element: HTMLElement, name: string): InlineProperty =>
  ({ value: element.style.getPropertyValue(name), priority: element.style.getPropertyPriority(name) })

/** Puts back the author's inline `name` if it still holds the hold's value; true when it did. */
function restoreInline(element: HTMLElement, name: string, saved: InlineProperty, heldValue: string): boolean {
  if (element.style.getPropertyValue(name) !== heldValue) return false
  if (saved.value) element.style.setProperty(name, saved.value, saved.priority)
  else element.style.removeProperty(name)
  return true
}

const hidesLayout = (hold: HeldElement) => [...hold.owners.values()].some(Boolean)

/** Ends the visibility and display transitions in `element` and its subtree, so they show their end value now. */
function settleTransitions(element: HTMLElement): void {
  for (const animation of element.getAnimations({ subtree: true })) {
    const property = 'transitionProperty' in animation ? animation.transitionProperty : null
    if (property === 'visibility' || property === 'display') animation.finish()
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

function remember(element: HTMLElement): void {
  written.set(element, new Map(HOLD_ATTRIBUTES.map(name => [name, element.getAttribute(name)])))
}

function writeHeldPaint(element: HTMLElement, hold: HeldElement): void {
  element.style.setProperty('visibility', 'hidden', 'important')
  if (hidesLayout(hold)) element.style.setProperty('display', 'none', 'important')
  else restoreInline(element, 'display', hold.display, 'none')
}

function focusedInside(element: HTMLElement): HTMLElement | null {
  const focused = element.ownerDocument.activeElement
  return focused instanceof HTMLElement && element.contains(focused) ? focused : null
}

function hold(element: HTMLElement, owner: PageHoldOwner, hideLayout: boolean): void {
  const known = holds.get(element)
  if (known) {
    const before = hidesLayout(known)
    known.owners.set(owner, hideLayout)
    if (hidesLayout(known) === before) return
    writeHeldPaint(element, known)
    remember(element)
    settleTransitions(element)
    return
  }
  const focused = focusedInside(element)
  const state: HeldElement = {
    visibility: inlineOf(element, 'visibility'),
    display: inlineOf(element, 'display'),
    inert: element.inert,
    ariaHidden: element.getAttribute('aria-hidden'),
    focus: focused ? { element: focused, visible: focused.matches(':focus-visible') } : null,
    owners: new Map([[owner, hideLayout]]),
  }
  holds.set(element, state)
  // Blurred here rather than by inert's focus fixup, which runs at the next
  // style update and would reach a follower as the page's own focusout.
  focused?.blur()
  writeHeldPaint(element, state)
  element.inert = true
  element.setAttribute('aria-hidden', 'true')
  element.setAttribute(HELD_PAGE_ATTRIBUTE, hideLayout ? 'layout' : 'paint')
  remember(element)
  settleTransitions(element)
}

function release(element: HTMLElement, owner: PageHoldOwner): void {
  const state = holds.get(element)
  if (!state || !state.owners.delete(owner)) return
  if (state.owners.size) {
    writeHeldPaint(element, state)
    element.setAttribute(HELD_PAGE_ATTRIBUTE, hidesLayout(state) ? 'layout' : 'paint')
    remember(element)
    settleTransitions(element)
    return
  }
  holds.delete(element)
  restoreInline(element, 'visibility', state.visibility, 'hidden')
  restoreInline(element, 'display', state.display, 'none')
  if (element.inert) element.inert = state.inert
  if (element.getAttribute('aria-hidden') === 'true') {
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
 * Whether `event` reports a visibility or display transition inside a held
 * element. A hold and each lift's put-back start one on content that
 * transitions those properties, and finishing it still dispatches its events,
 * so a listener that rebuilt on them would lift again and never settle.
 */
export function isPageHoldTransition(event: Event): boolean {
  if (!('propertyName' in event) || !(event.target instanceof Element)) return false
  if (event.propertyName !== 'visibility' && event.propertyName !== 'display') return false
  return event.target.closest(`[${HELD_PAGE_ATTRIBUTE}]`) !== null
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
  const lifted: Array<{ readonly element: HTMLElement; readonly shown: boolean; readonly placed: boolean }> = []
  for (const [element, state] of held) {
    const shown = restoreInline(element, 'visibility', state.visibility, 'hidden')
    const placed = restoreInline(element, 'display', state.display, 'none')
    if (shown || placed) lifted.push({ element, shown, placed })
  }
  try {
    for (const { element } of lifted) settleTransitions(element)
    return read()
  } finally {
    for (const { element, shown, placed } of lifted) {
      if (shown) element.style.setProperty('visibility', 'hidden', 'important')
      if (placed) element.style.setProperty('display', 'none', 'important')
      remember(element)
      settleBeforePaint(element)
    }
  }
}
