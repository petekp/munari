// ElementSurface mixed build check — a copy build still running when the
// hold blurs the element must not show part of the element focused and part
// blurred (decisions.md #125). The form carries a magenta bar that a copy
// reads in its first slice and a red bar it reads after 1,500 elements, both
// shown only while focus is in the form. Each cycle lands the Surface,
// focuses the field, so a build of the focused form starts, and lifts the
// Surface while that build runs, so the hold blurs the field during it. The
// scene must then draw both bars or neither. elementSurfaceHold.mjs runs it
// with the other hold cases; sourcePatches.mjs serves its fault.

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

/** Waits for a copy that came after `after` and for the canvas to settle. */
async function copiedAfter(page, after, label) {
  await page.waitForFunction((after) => window.elementSurfaceProof.copyChanges.some((change) => change.at > after), { timeout: 20_000 }, after)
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
      // Two frames after the focus, the build it set off has read its first slices.
      const focusedAt = await page.evaluate(async () => {
        document.getElementById('email').focus()
        const at = performance.now()
        for (let frame = 0; frame < 2; frame++) await new Promise((resolve) => requestAnimationFrame(resolve))
        window.elementSurfaceProof.lift()
        return at
      })
      await holdIs(page, true, `${name} lift`)
      const heldAt = await page.evaluate(() => window.elementSurfaceProof.holdChanges.at(-1).at)
      await copiedAfter(page, heldAt, name)
      const changes = await page.evaluate(() => window.elementSurfaceProof.copyChanges)
      const early = changes.filter((change) => change.at > focusedAt && change.at <= heldAt)
      assert.deepEqual(early.map((change) => change.id), [], `${name}: a copy finished between the focus and the hold, so no build ran across the blur and the case tests nothing`)
      const bars = await barsIn(helper, await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false }), clip, dpr)
      const first = bars.magenta !== null
      const last = bars.red !== null
      assert.equal(last, first, `${name}: the scene drew the ${first ? 'first' : 'last'} focus bar without the ${first ? 'last' : 'first'}, so the copy read part of the form focused and part blurred`)
      const copiedAt = changes.find((change) => change.at > heldAt).at
      cycles.push({ heldMs: Math.round(heldAt - focusedAt), copiedMs: Math.round(copiedAt - focusedAt), focusBars: first })
    }
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { cycles }
  } finally {
    await helper.close()
    await page.close()
  }
}
