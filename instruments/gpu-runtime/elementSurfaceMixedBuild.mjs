// ElementSurface mixed build check — a copy build still running when the hold
// blurs the element must not show part of the element focused and part
// blurred (decisions.md #125). The form carries a magenta bar that a copy
// reads early and a red bar it reads after 1,500 elements, both shown only
// while focus is in the form. The case lands the Surface, waits for the
// copies the landing set off, and focuses the field, so a build
// of the focused form starts. That build pauses at the yield after the
// magenta bar, and past it copies one element a slice. The Surface lifts,
// committed in that task, and the build resumes once, so it reads the
// lift's writes before the hold, then pauses again until the hold has
// blurred the field. The scene must then draw both bars or neither. A lift
// two frames after the focus left where the blur fell to the runner's
// speed, and a restart before the hold made the case test nothing: on m2
// (2026-12-14) under behind-drops-copy it sent the Surface to the page in
// 3 of 3 runs. Two changes restarted it: a build still running at the
// focus, and the lift's re-render, in which React rewrites the field's
// attributes to the values they had. So the case waits for the follower
// before the focus and checks that the copy did not fall behind before the
// hold. The fixture's copyChanges time a copy's entry into the document,
// and a landed Surface keeps its copy out of it, so the copy shown at the
// focus enters after the lift. elementSurfaceHold.mjs runs it with the
// other hold cases; sourcePatches.mjs serves its faults.

import assert from 'node:assert/strict'
import { installBuildPause } from './copyBuildPause.mjs'
import { barsIn } from './elementSurfaceHoldMotion.mjs'
import { clipAround, formGeometry, openElementSurface, waitForElementSurface } from './elementSurfaceCheck.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The source cuts its store exact 100 ms after the box last moved (decisions.md #15).
const SETTLE_WAIT_MS = 500

// The scene draws the first copy of the 1,500-element form 9.7–10.8 s after
// navigation on snapDOM at 3x CPU throttle (m2, headless Chrome, 2026-12-15,
// 120 loads), so the first lift needs more than the 10 s every later hold gets.
const FIRST_LIFT_WAIT_MS = 30_000

const holdIs = (page, held, label, timeout = 10_000) => page.waitForFunction((held) => window.elementSurfaceProof.holdChanges.at(-1)?.held === held, { timeout }, held)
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
    await holdIs(page, true, `${label} first lift`, FIRST_LIFT_WAIT_MS)
    await installBuildPause(page)
    const clip = clipAround(await formGeometry(page))
    await page.evaluate(() => window.elementSurfaceProof.land())
    await holdIs(page, false, `${label} landing`)
    await page.waitForFunction(() => !window.elementSurfaceProof.copyQueued(), { timeout: 20_000 })
      .catch(() => assert.fail(`${label}: the copies the landing set off never finished`))
    const setup = await page.evaluate(async (timeout) => {
      const proof = window.elementSurfaceProof
      const form = document.getElementById('form')
      // A copy reads level by level, in this order.
      const order = [form]
      for (let index = 0; index < order.length; index++) order.push(...order[index].children)
      const firstBar = order.indexOf(form.querySelector('.focus-bar-first'))
      const until = async (ready) => {
        const end = performance.now() + timeout
        while (!ready()) {
          if (performance.now() > end) return false
          await new Promise((resolve) => setTimeout(resolve, 0))
        }
        return true
      }
      const idleAtFocus = !proof.copyQueued()
      const shownAtFocus = proof.copyShown()
      // Past the first bar, each slice copies one element, so the build reaches the last bar only after the hold.
      proof.endSlice = (copied) => copied > firstBar
      proof.pauseBuild((job) => job.copied() > firstBar)
      document.getElementById('email').focus()
      const focusedAt = performance.now()
      if (!await until(() => proof.pausedBuild)) return { failure: 'the build the focus set off never yielded after it read the first focus bar' }
      proof.liftNow()
      // The build's observer takes the commit's records before it resumes.
      await Promise.resolve()
      // Resumes the build, which pauses again at its next yield.
      proof.pauseBuild()
      if (!await until(() => proof.pausedBuild)) return { failure: 'the build never yielded again after the lift' }
      const pausedAgainAt = proof.pausedBuild.at
      const early = proof.holdChanges.find((change) => change.held && change.at > focusedAt && change.at < pausedAgainAt)
      if (early && early.presentation !== 'scene') return { failure: `the form was hidden while the Surface presented ${early.presentation ?? 'nothing yet'}, before the scene drew its copy` }
      if (early) return { failure: 'the hold began before the build paused the second time' }
      return { failure: null, focusedAt, idleAtFocus, shownAtFocus }
    }, 10_000)
    assert.equal(setup.failure, null, `${label}: ${setup.failure}`)
    const { focusedAt, idleAtFocus, shownAtFocus } = setup
    assert.ok(idleAtFocus, `${label}: a build was running or queued at the focus, so the focus restarted it`)
    assert.notEqual(shownAtFocus, '', `${label}: no copy was on show at the focus`)
    await holdIs(page, true, `${label} lift`)
    const held = await page.evaluate(() => window.elementSurfaceProof.holdChanges.at(-1))
    assert.equal(held.presentation, 'scene', `${label}: the form was hidden while the Surface presented ${held.presentation ?? 'nothing yet'}, before the scene drew its copy`)
    const heldAt = held.at
    const behindBeforeHold = await page.evaluate(({ focusedAt, heldAt }) => window.elementSurfaceProof.behindChanges.some((change) => change.behind && change.at > focusedAt && change.at <= heldAt), { focusedAt, heldAt })
    assert.ok(!behindBeforeHold, `${label}: the copy fell behind between the focus and the hold, though only the focus changed the form`)
    const pausedAt = await page.evaluate(() => window.elementSurfaceProof.pausedBuild?.at ?? null)
    assert.ok(pausedAt !== null && pausedAt <= heldAt, `${label}: no build was paused when the hold began, so none ran across the blur`)
    await page.evaluate(() => {
      const proof = window.elementSurfaceProof
      proof.endSlice = null
      proof.pausedBuild.resume()
    })
    await copiedAfter(page, heldAt, shownAtFocus, label)
    const bars = await barsIn(helper, await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false }), clip, dpr)
    const first = bars.magenta !== null
    const last = bars.red !== null
    assert.equal(last, first, `${label}: the scene drew the ${first ? 'first' : 'last'} focus bar without the ${first ? 'last' : 'first'}, so the copy read part of the form focused and part blurred`)
    const changes = await page.evaluate(() => window.elementSurfaceProof.copyChanges)
    const copiedAt = changes.find((change) => change.at > heldAt && change.id !== shownAtFocus).at
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { heldMs: Math.round(heldAt - focusedAt), copiedMs: Math.round(copiedAt - focusedAt), focusBars: first }
  } finally {
    await helper.close()
    await page.close()
  }
}
