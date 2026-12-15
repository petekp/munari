// ElementSurface control state check — a copy follows a form control whose
// state changed with no attribute left changed (restoredWrites.ts in core).
// React toggles a controlled checkbox by writing its name away and back and
// setting `checked`, a property: the copy follower and the copy build each
// tell that commit from one that changed nothing only by comparing the
// controls with the state they had at the previous batch. Dropping every attribute write
// that a batch restores lost the toggle (happy-dom probe, React 19,
// 2026-12-15).
//
// Checkbox: with the follower idle, the fixture toggles the checkbox from
// outside the form, and then back. Each toggle's records must all write a
// control's attributes back to their values, or the case tests nothing. The
// copy drawn after the first must match a copy of a page loaded checked, and
// the copy drawn after the second the copy drawn before the first: a
// comparison with the controls as the first copy read them takes the toggle
// back as no change.
//
// Checkbox mid-build: a build pauses after it read the bar that shows the
// checkbox and before the checkbox, the toggle lands, with the same records,
// and the build resumes. It must start over, so a new build begins before it
// finishes: finished, it would show the bar unchecked beside a checked box
// until the next build. The case watches the builds themselves, not
// copyBehind, which a fault in the status alone would clear.
//
// sourcePatches.mjs serves the faults: `follower-control-state-unread` and
// `build-control-state-unread` make one comparison answer unchanged, and
// `follower-control-state-stale` keeps the follower comparing with the
// controls as they were at its start.

import assert from 'node:assert/strict'
import { installBuildPause } from './copyBuildPause.mjs'
import { CHANNEL_DELTA, score } from './captureFidelityCheck.mjs'
import { attachDrawnCopy, clipAround, formGeometry, openElementSurface, waitForElementSurface } from './elementSurfaceCheck.mjs'

// Long enough for the copy follower's next frame, a build and its upload.
const FOLLOW_WAIT_MS = 5_000
// The source cuts its store exact 100 ms after the box last moved (decisions.md #15).
const SETTLE_WAIT_MS = 500

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Serves `proof.toggleRecorded(checked)`, which toggles the checkbox in one
 * task and returns how many records the toggle wrote, and a failure unless
 * the box ended `checked` and each record wrote a form control's attribute
 * back to the value it had.
 */
const serveToggleRecorded = (page) => page.evaluate(() => {
  const proof = window.elementSurfaceProof
  proof.toggleRecorded = (checked = true) => {
    const form = document.getElementById('form')
    const observer = new MutationObserver(() => {})
    observer.observe(form, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true })
    proof.checkbox.toggle()
    const records = observer.takeRecords()
    observer.disconnect()
    const firstOld = new Map()
    for (const record of records) {
      if (record.type !== 'attributes' || !(record.target instanceof Element)) continue
      const byName = firstOld.get(record.target) ?? new Map()
      if (!byName.has(record.attributeName)) byName.set(record.attributeName, record.oldValue)
      firstOld.set(record.target, byName)
    }
    const restoredOnly = records.length > 0 && records.every((record) => record.type === 'attributes' && record.target instanceof HTMLInputElement &&
      record.target.getAttribute(record.attributeName) === firstOld.get(record.target).get(record.attributeName))
    const failure = document.getElementById('agree').checked !== checked
      ? `the toggle left the checkbox ${checked ? 'unchecked' : 'checked'}`
      : restoredOnly ? null : `the toggle wrote ${records.length} records, not only a control's attributes written back to their values, so the case tests nothing`
    return { records: records.length, failure }
  }
})

async function openDrawnCheckbox(browser, baseUrl, { engine, dpr, checked, name }) {
  const opened = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&attach=later&checkbox=1${checked ? '&checked=1' : ''}`)
  try {
    await opened.page.evaluate(() => window.elementSurfaceProof.cover(true))
    await attachDrawnCopy(opened.page, name)
    await opened.page.waitForFunction(() => !window.elementSurfaceProof.copyQueued(), { timeout: 20_000 })
      .catch(() => assert.fail(`${name}: the copies the attach set off never finished`))
    await serveToggleRecorded(opened.page)
  } catch (error) {
    await opened.page.close()
    throw error
  }
  return opened
}

async function shotOfCopy(page, name) {
  await sleep(SETTLE_WAIT_MS)
  await waitForElementSurface(page, `${name} settle`, () => window.elementSurfaceProof.settled())
  const geometry = await formGeometry(page)
  return { geometry, png: await page.screenshot({ encoding: 'base64', clip: clipAround(geometry), captureBeyondViewport: false }) }
}

async function checkCheckbox(browser, helper, baseUrl, { engine, dpr }) {
  const name = `checkbox ${engine} @${dpr}x`
  const toggled = await openDrawnCheckbox(browser, baseUrl, { engine, dpr, checked: false, name })
  let followed
  let toggle
  try {
    const toggleFollowed = async (checked, unfollowed) => {
      const builds = await toggled.page.evaluate(() => window.elementSurfaceProof.copyBuilds())
      const recorded = await toggled.page.evaluate((checked) => window.elementSurfaceProof.toggleRecorded(checked), checked)
      assert.equal(recorded.failure, null, `${name}: ${recorded.failure}`)
      await toggled.page.waitForFunction((before) => {
        const proof = window.elementSurfaceProof
        return proof.copyBuilds() !== before && !proof.copyQueued()
      }, { timeout: FOLLOW_WAIT_MS }, builds)
        .catch(() => assert.fail(`${name}: ${unfollowed}`))
      return recorded
    }
    const initial = await shotOfCopy(toggled.page, `${name} before the toggle`)
    toggle = await toggleFollowed(true, 'no copy followed the checkbox toggled from outside the form')
    followed = await shotOfCopy(toggled.page, name)
    await toggleFollowed(false, 'no copy followed the checkbox toggled back')
    const back = await shotOfCopy(toggled.page, `${name} toggled back`)
    assert.deepEqual(back.geometry, initial.geometry, `${name}: the form toggled back lies elsewhere than before the toggle`)
    const [againstInitial] = await score(helper, [back.png], initial.geometry, clipAround(initial.geometry), dpr, initial.png)
    assert.equal(againstInitial.differing, 0, `${name}: the copy after the toggle back differs from the copy before the toggle on ${againstInitial.differing} of ${againstInitial.pixels} pixels (channel delta over ${CHANNEL_DELTA})`)
    assert.deepEqual(toggled.errors, [], `${name} errors: ${toggled.errors.join('; ')}`)
  } finally {
    await toggled.page.close()
  }
  const loaded = await openDrawnCheckbox(browser, baseUrl, { engine, dpr, checked: true, name: `${name} loaded checked` })
  let fresh
  try {
    fresh = await shotOfCopy(loaded.page, `${name} loaded checked`)
    assert.deepEqual(loaded.errors, [], `${name} loaded checked errors: ${loaded.errors.join('; ')}`)
  } finally {
    await loaded.page.close()
  }
  assert.deepEqual(followed.geometry, fresh.geometry, `${name}: the toggled form lies elsewhere than a form loaded checked`)
  const [againstFresh] = await score(helper, [followed.png], fresh.geometry, clipAround(fresh.geometry), dpr, fresh.png)
  assert.equal(againstFresh.differing, 0, `${name}: the copy after the toggle differs from a copy of a page loaded checked on ${againstFresh.differing} of ${againstFresh.pixels} pixels (channel delta over ${CHANNEL_DELTA})`)
  return { records: toggle.records, againstFresh: againstFresh.differing }
}

async function checkCheckboxMidBuild(browser, baseUrl, { engine, dpr }) {
  const name = `checkbox mid-build ${engine} @${dpr}x`
  const { page, errors } = await openDrawnCheckbox(browser, baseUrl, { engine, dpr, checked: false, name })
  try {
    await installBuildPause(page)
    const run = await page.evaluate(async (timeout) => {
      const proof = window.elementSurfaceProof
      const form = document.getElementById('form')
      // A copy reads level by level, in this order.
      const order = [form]
      for (let index = 0; index < order.length; index++) order.push(...order[index].children)
      const look = order.indexOf(document.getElementById('agree-look'))
      const box = order.indexOf(document.getElementById('agree'))
      if (look < 0 || box <= look) return { failure: 'the bar does not come before the checkbox in the order a copy reads' }
      const until = async (ready) => {
        const end = performance.now() + timeout
        while (!ready()) {
          if (performance.now() > end) return false
          await new Promise((resolve) => setTimeout(resolve, 0))
        }
        return true
      }
      proof.endSlice = (copied) => copied > look
      proof.pauseBuild((job) => job.copied() > look)
      proof.touch()
      if (!await until(() => proof.pausedBuild)) return { failure: 'the build the touch set off never yielded after it read the bar' }
      const { job: paused, copied } = proof.pausedBuild
      if (copied > box) return { failure: `the build had copied the checkbox (${copied} elements) when it paused` }
      const builtBefore = proof.copiesBuilt ?? 0
      const { failure } = proof.toggleRecorded()
      if (failure) return { failure }
      // The build's observer takes the toggle's records before it resumes.
      await Promise.resolve()
      // Every build now yields after each element, and the next one to start pauses at its first yield.
      proof.endSlice = () => true
      proof.pauseBuild((job) => job !== paused)
      const another = await until(() => proof.pausedBuild !== null)
      const restarted = another && (proof.copiesBuilt ?? 0) === builtBefore
      proof.endSlice = null
      proof.pauseBuild(() => false)
      return { failure: null, restarted, copied }
    }, FOLLOW_WAIT_MS)
    assert.equal(run.failure, null, `${name}: ${run.failure}`)
    assert.ok(run.restarted, `${name}: the build that read the bar unchecked kept on after the checkbox toggled, so its copy shows the bar unchecked beside a checked box`)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return { pausedAfter: run.copied }
  } finally {
    await page.close()
  }
}

/** Both checkbox cases on both engines at scale 1 and 2, each a case a served fault can name. */
export const controlStateCases = ['native', 'snapdom'].flatMap((engine) => [1, 2].flatMap((dpr) => [
  { label: `checkbox ${engine} @${dpr}x`, run: (browser, baseUrl, helper) => checkCheckbox(browser, helper, baseUrl, { engine, dpr }) },
  { label: `checkbox mid-build ${engine} @${dpr}x`, run: (browser, baseUrl) => checkCheckboxMidBuild(browser, baseUrl, { engine, dpr }) },
]))
