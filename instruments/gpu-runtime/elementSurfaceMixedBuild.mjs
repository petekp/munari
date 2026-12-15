// ElementSurface mixed build check — a copy build still running when the hold
// blurs the element must not show part of the element focused and part
// blurred (decisions.md #125). The form carries a magenta bar that a copy
// reads in its first slice and a red bar it reads after 1,500 elements, both
// shown only while focus is in the form. Each cycle lands the Surface, waits
// for the copies the landing and a blur set off, focuses the field, so a
// build of the focused form starts, and lifts the Surface while that build
// runs, so the hold blurs the field during it. The scene must then draw both
// bars or neither. A restart of that build before the hold marks the copy
// behind, and on m2 (2026-12-14) under behind-drops-copy it sent the Surface
// to the page in 3 of 3 runs, so the hold began only after a copy finished
// and the case tested nothing. Two changes restarted it: a build still
// running at the focus, and the lift's re-render, in which React rewrites the
// field's attributes to the values they had, until the copy dropped writes a
// batch restores. So the case waits for the follower before the focus and
// checks that the copy did not fall behind before the hold. The fixture's
// copyChanges time a copy's entry into the document, and a landed Surface
// keeps its copy out of it, so the copy shown at the focus enters after the
// lift; only a copy built after the focus counts against the case.
// elementSurfaceHold.mjs runs it with the other hold cases; sourcePatches.mjs
// serves its faults.

import assert from 'node:assert/strict'
import { barsIn } from './elementSurfaceHoldMotion.mjs'
import { clipAround, formGeometry, openElementSurface, waitForElementSurface } from './elementSurfaceCheck.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The source cuts its store exact 100 ms after the box last moved (decisions.md #15).
const SETTLE_WAIT_MS = 500
// Three lifts: each blur lands at its own point of the build.
const CYCLES = 3

const holdIs = (page, held, label) => page.waitForFunction((held) => window.elementSurfaceProof.holdChanges.at(-1)?.held === held, { timeout: 10_000 }, held)
  .catch(() => assert.fail(`${label}: the form was ${held ? 'not held' : 'still held'}`))

/** Waits for a copy other than `shown` that came after `after`, and for the canvas to settle. */
async function copiedAfter(page, after, shown, label) {
  await page.waitForFunction((after, shown) => window.elementSurfaceProof.copyChanges.some((change) => change.at > after && change.id !== shown), { timeout: 20_000 }, after, shown)
    .catch(() => assert.fail(`${label}: no copy finished`))
  await waitForElementSurface(page, `${label} settle`, () => window.elementSurfaceProof.settled())
  await sleep(SETTLE_WAIT_MS)
}

export async function checkMixedBuild(browser, baseUrl, { engine, dpr, label }) {
  const helper = await browser.newPage()
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&focusBars=1`)
  try {
    await holdIs(page, true, `${label} first lift`)
    const clip = clipAround(await formGeometry(page))
    const cycles = []
    for (let cycle = 0; cycle < CYCLES; cycle++) {
      const name = `${label} cycle ${cycle}`
      await page.evaluate(() => window.elementSurfaceProof.land())
      await holdIs(page, false, `${name} landing`)
      // The release gives focus back to the field it blurred.
      await page.evaluate(() => document.getElementById('email').blur())
      await page.waitForFunction(() => !window.elementSurfaceProof.copyQueued(), { timeout: 20_000 })
        .catch(() => assert.fail(`${name}: the copies the blur set off never finished`))
      // Two frames after the focus, the build it set off has read its first slices.
      const { focusedAt, idleAtFocus, shownAtFocus } = await page.evaluate(async () => {
        const idleAtFocus = !window.elementSurfaceProof.copyQueued()
        const shownAtFocus = window.elementSurfaceProof.copyShown()
        document.getElementById('email').focus()
        const at = performance.now()
        for (let frame = 0; frame < 2; frame++) await new Promise((resolve) => requestAnimationFrame(resolve))
        window.elementSurfaceProof.lift()
        return { focusedAt: at, idleAtFocus, shownAtFocus }
      })
      assert.ok(idleAtFocus, `${name}: a build was running or queued at the focus, so the focus restarted it`)
      assert.notEqual(shownAtFocus, '', `${name}: no copy was on show at the focus`)
      await holdIs(page, true, `${name} lift`)
      const heldAt = await page.evaluate(() => window.elementSurfaceProof.holdChanges.at(-1).at)
      const behindBeforeHold = await page.evaluate(({ focusedAt, heldAt }) => window.elementSurfaceProof.behindChanges.some((change) => change.behind && change.at > focusedAt && change.at <= heldAt), { focusedAt, heldAt })
      assert.ok(!behindBeforeHold, `${name}: the copy fell behind between the focus and the hold, though only the focus changed the form`)
      await copiedAfter(page, heldAt, shownAtFocus, name)
      const changes = await page.evaluate(() => window.elementSurfaceProof.copyChanges)
      const early = changes.filter((change) => change.at > focusedAt && change.at <= heldAt && change.id !== shownAtFocus)
      assert.deepEqual(early.map((change) => change.id), [], `${name}: a copy finished between the focus and the hold, so no build ran across the blur and the case tests nothing`)
      const bars = await barsIn(helper, await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false }), clip, dpr)
      const first = bars.magenta !== null
      const last = bars.red !== null
      assert.equal(last, first, `${name}: the scene drew the ${first ? 'first' : 'last'} focus bar without the ${first ? 'last' : 'first'}, so the copy read part of the form focused and part blurred`)
      const copiedAt = changes.find((change) => change.at > heldAt && change.id !== shownAtFocus).at
      cycles.push({ heldMs: Math.round(heldAt - focusedAt), copiedMs: Math.round(copiedAt - focusedAt), focusBars: first })
    }
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { cycles }
  } finally {
    await helper.close()
    await page.close()
  }
}
