// Copy reach — what selection, find-in-page, Tab and assistive technology
// may reach in an element's copy.
//
// The law: a copy carries the page's own inert and aria-hidden, never a
// hold's, and every copied control is inert. The copy's text stands in for
// its element while a hold hides the element (decisions.md #125), but a
// copied control is dead: an edit there is lost at the next copy, and Enter
// can submit a copied form. The faults: a copy rebuilt during a hold cloned
// the hold's inert and aria-hidden, so the text it stood in for was in no
// tree selection or find-in-page reaches, and a held form's copied field took
// Tab focus (three-model review, 2026-12-15; gate:gpu `hold focus-rebuild`
// and the held cases' Tab check).
//
// Ownership: elementCopy.ts calls writeCopyReach on each copied element;
// pageHoldRecords.ts keeps the page's own values; the /gpu hold decides
// whether the copy's wrapper is reachable at all (setHeldStandIn).

import { pageHeldAttributes } from '@munari/core'

/** Anything a visitor can focus, edit or activate. */
const COPY_CONTROLS = 'a[href], area[href], button, input, select, textarea, summary, iframe, embed, object, audio[controls], video[controls], [tabindex], [contenteditable]:not([contenteditable="false"])'

/** Writes on `target`, the copy of `source`, what the page lets a visitor reach. */
export function writeCopyReach(source: Element, target: Element): void {
  const pageOwn = pageHeldAttributes(source)
  if (pageOwn) {
    target.toggleAttribute('inert', pageOwn.inert)
    if (pageOwn.ariaHidden === null) target.removeAttribute('aria-hidden')
    else target.setAttribute('aria-hidden', pageOwn.ariaHidden)
  }
  if (target.matches(COPY_CONTROLS)) target.toggleAttribute('inert', true)
}
