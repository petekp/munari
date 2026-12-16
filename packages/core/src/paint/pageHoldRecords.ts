// Page hold records — what a hold keeps per element, so that the hold, its
// release and a copy's read of the page's own attributes agree on one record.
//
// The law: a content hold replaces inert and aria-hidden and records the
// page's own writes of either during the hold; the release, and a copy built
// during the hold, use the page's value. The fault: a copy rebuilt while its
// element was held cloned the hold's inert and aria-hidden, so the copy that
// stands in for the hidden element was out of reach of selection and
// find-in-page (three-model review, 2026-12-15; gate:gpu `hold focus-rebuild`).
//
// Ownership: pageHold.ts writes and releases these records; elementCopy.ts
// reads pageHeldAttributes.

/** Whoever holds an element: compared by identity, so one owner's release leaves another's hold. */
export type PageHoldOwner = WeakKey

export interface OwnerChoice {
  readonly hideLayout: boolean
  readonly stopMotion: (() => () => void) | null
}

/** A content hold hides the element and everything in it; a box hold hides only the element's own box. */
export type HoldKind = 'content' | 'box'

export interface InlineProperty {
  readonly value: string
  readonly priority: string
}

export interface HoldRecord {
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
export interface HeldBox extends HoldRecord {
  readonly kind: 'box'
}

/** What a content hold replaced on one element beyond its inline paint, put back at the last release. */
export interface HeldContent extends HoldRecord {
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

export type HeldElement = HeldBox | HeldContent

export const holds = new WeakMap<HTMLElement, HeldElement>()

/**
 * The page's own inert and aria-hidden on a content-held element, as the
 * release would leave them; null when no content hold is on it. A copy of the
 * element reads these rather than the hold's writes.
 */
export function pageHeldAttributes(element: Element): { readonly inert: boolean; readonly ariaHidden: string | null } | null {
  const state = element instanceof HTMLElement ? holds.get(element) : undefined
  if (!(element instanceof HTMLElement) || state?.kind !== 'content') return null
  for (const record of state.pageWrites.takeRecords()) if (record.attributeName) state.pageWrote.add(record.attributeName)
  return {
    inert: state.pageWrote.has('inert') ? element.inert : state.inert,
    ariaHidden: state.pageWrote.has('aria-hidden') ? element.getAttribute('aria-hidden') : state.ariaHidden,
  }
}
