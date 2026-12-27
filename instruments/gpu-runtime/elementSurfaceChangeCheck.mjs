// ElementSurface element change check — an ElementSurface pointed at another
// element, or at none, after a frame's draw leaves the scene in the paint that
// gives the page its first element back (decisions/surface-removal.md #126).
//
// ElementSurface starts a new Surface for each element, so the change
// unmounts the first element's Surface: its hold gives the form back in the
// React commit, and the canvas must draw without the form's copy before the
// next paint. The case changes the element in a microtask after a frame's
// draw, as an onFrame-driven update does, then reads in that task whether
// the form is still held and whether the canvas drew again. It counts draws,
// not composited pixels, as surfaceUnmountCheck.mjs does for a Surface.
//
// sourcePatches.mjs serves a deliberate fault for each: `element-kept`
// keeps one Surface across elements, so a swap unmounts nothing, and
// `unregister-undrawn` leaves an unmounted Surface on the canvas until its
// next frame.

import assert from 'node:assert/strict'
import { attachDrawnCopy, openElementSurface } from './elementSurfaceCheck.mjs'

// A frame drawn after the resize the case dispatches, with room for a busy runner.
const FRAME_WAIT_MS = 5_000

async function checkElementChange(browser, baseUrl, { next, engine, dpr }) {
  const name = `element ${next === 'other' ? 'swap' : 'unset'} ${engine} @${dpr}x`
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&attach=later&change=1`)
  try {
    await attachDrawnCopy(page, name)
    const held = await page.evaluate(() => document.getElementById('form').hasAttribute('data-munari-held'))
    assert.ok(held, `${name}: the form was not held while the scene drew its copy, so the case tests nothing`)
    const change = await page.evaluate((next, waitMs) => {
      const changed = window.elementSurfaceProof.changeElementAfterDraw(next)
      window.dispatchEvent(new Event('resize'))
      return Promise.race([changed, new Promise((resolve) => setTimeout(() => resolve(null), waitMs))])
    }, next, FRAME_WAIT_MS)
    assert.ok(change, `${name}: the ElementSurface drew no frame within ${FRAME_WAIT_MS} ms of the resize, so the element never changed`)
    assert.equal(change.formHeld, false, `${name}: the form stayed held after the ElementSurface left it`)
    assert.ok(
      change.drawsBeforePaint > change.drawsBefore,
      `${name}: the canvas did not draw between the element change after a frame's draw and the next paint (draws ${change.drawsBefore} -> ${change.drawsBeforePaint}), so that paint showed the form beside its copy`,
    )
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return change
  } finally {
    await page.close()
  }
}

/** A swap to another element and a change to none, on both engines at scale 1 and 2, each a case a served fault can name. */
export const elementChangeCases = ['other', 'none'].flatMap((next) => ['native', 'snapdom'].flatMap((engine) => [1, 2].map((dpr) => ({
  label: `element ${next === 'other' ? 'swap' : 'unset'} ${engine} @${dpr}x`,
  dpr,
  run: (browser, baseUrl) => checkElementChange(browser, baseUrl, { next, engine, dpr }),
}))))
