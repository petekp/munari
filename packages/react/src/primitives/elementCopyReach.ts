// Copy reach — what selection, find-in-page, Tab and assistive technology
// may reach in an element's copy.
//
// The law: a copy carries the page's own inert and aria-hidden, never a
// hold's; every copied control is inert; and nothing else in a copy takes
// focus or edits. The copy's text stands in for its element while a hold
// hides the element (decisions.md #125), but a copied control is dead: an
// edit there is lost at the next copy, and Enter can submit a copied form.
// inert covers a whole subtree, so only a control, whose text is its label,
// may carry it; a focusable scroll region or an editable block loses its
// tabindex and contenteditable instead, and keeps its text reachable. The
// faults: a copy rebuilt during a hold cloned the hold's inert and
// aria-hidden, and a held form's copied field took Tab focus (three-model
// review, 2026-12-15; gate:gpu `hold focus-rebuild` and the held cases' Tab
// check); then inert on every `[tabindex]` hid a scroll region's prose, and
// on a `tabindex` root all of the element's text, while held (nightly review
// #321, 2026-12-16; gate:gpu's held cases, whose note sits in such a region).
//
// Ownership: elementCopy.ts calls writeCopyReach on each copied element and
// ends each copied element's style with COPY_READ_ONLY;
// pageHoldRecords.ts keeps the page's own values; the /gpu hold decides
// whether the copy's wrapper is reachable at all (setHeldStandIn).

import { pageHeldAttributes } from '@munari/core'

/** Elements a visitor activates or edits, whose text is their own label. */
const COPY_CONTROLS = 'a[href], area[href], button, input, select, textarea, summary, iframe, embed, object, audio[controls], video[controls]'

/**
 * Ends a copied element's inline style. The copy inlines the page's computed
 * style, and Chrome computes `-webkit-user-modify: read-write` under
 * `contenteditable`, which keeps a copy editable and focusable without the
 * attribute.
 */
export const COPY_READ_ONLY = '-webkit-user-modify:read-only!important;'

/** Writes on `target`, the copy of `source`, what the page lets a visitor reach. */
export function writeCopyReach(source: Element, target: Element): void {
  const pageOwn = pageHeldAttributes(source)
  if (pageOwn) {
    target.toggleAttribute('inert', pageOwn.inert)
    if (pageOwn.ariaHidden === null) target.removeAttribute('aria-hidden')
    else target.setAttribute('aria-hidden', pageOwn.ariaHidden)
  }
  if (target.matches(COPY_CONTROLS)) target.toggleAttribute('inert', true)
  target.removeAttribute('tabindex')
  target.removeAttribute('contenteditable')
}
