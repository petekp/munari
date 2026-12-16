// ElementSurface editable hold — a held form with an editable block, whose
// copy Tab must not reach (decisions.md #125). The copy drops
// `contenteditable` and ends its inline style with `-webkit-user-modify:
// read-only`, because Chrome computes `read-write` under `contenteditable` and
// the copy inlines its computed style: an inline `read-write` alone puts a
// copied block in the tab order (measured 2026-12-16).

import assert from 'node:assert/strict'
import { attachDrawnCopy, openElementSurface } from './elementSurfaceCheck.mjs'
import { tabIntoCopy } from './holdReach.mjs'

/**
 * A held form with an editable block. Its own case, because select-all of this
 * page returns no text while any editable block is live, so the land, detach,
 * loss and transition cases, which count the form's text by select-all, hold
 * a form without one.
 */
export async function checkEditableHold(browser, baseUrl, { engine, dpr, label }) {
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&attach=later&author=1&editable=1`)
  try {
    await attachDrawnCopy(page, label)
    const [held] = await page.evaluate(() => window.elementSurfaceProof.holdChanges)
    assert.ok(held?.held, `${label}: the form was not held once the copy drew`)
    const tabbed = await tabIntoCopy(page)
    assert.equal(tabbed, null, `${label}: Tab focused the copy's ${tabbed} while the form was held`)
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { tabbed }
  } finally {
    await page.close()
  }
}
