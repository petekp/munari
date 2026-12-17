// ElementSurface hold check — what an exclusive ElementSurface does to its
// element (decisions.md #125). The form is hidden, inert and aria-hidden only
// once the scene draws the copy, nothing of it shows where it stood, even a
// descendant styled `visibility: visible`, a click there reaches nothing of it,
// the form's text is reachable exactly once, by selection and find-in-page:
// in the copy while held and in the form after the release, Tab reaches no
// control in the copy, nor the copy of an editable block,
// a copy rebuilt while it is held keeps the focus ring the hold blurred and
// the form's text reachable once,
// a build running as the hold blurs the form shows no mix of the two,
// motion in the form lands where the scene's copy showed it, even in the frame
// after a native paint's first upload, and an animation
// the hold stopped at its end stays there, finished, after the release,
// and landing, removal and renderer loss each give back the author's inline
// visibility, inert and aria-hidden exactly. A form that transitions every
// property is hidden in the hold's own task without rebuilding its copy,
// and a page hold released from such an element shows it in the release's
// own task. In a Chrome without
// CanvasDrawElement, snapDOM still holds and releases, and with no engine to
// copy the form, nothing hides it.
//
// sourcePatches.mjs serves a deliberate fault for each; GPU_RUNTIME_FAULT
// runs only the cases the fault names and requires each to fail.

import assert from 'node:assert/strict'
import { launchChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { CHANNEL_DELTA, score } from './captureFidelityCheck.mjs'
import { attachDrawnCopy, clipAround, formGeometry, openElementSurface, waitForElementSurface } from './elementSurfaceCheck.mjs'
import { checkEditableHold } from './elementSurfaceHoldEditable.mjs'
import { checkHoldMotionFirstUpload } from './elementSurfaceHoldFirstUpload.mjs'
import { checkHoldMotion } from './elementSurfaceHoldMotion.mjs'
import { checkHoldMotionEnds } from './elementSurfaceHoldMotionEnds.mjs'
import { checkMixedBuild } from './elementSurfaceMixedBuild.mjs'
import { runTrackingCases, trackingCases } from './elementSurfaceTracking.mjs'
import { sentenceInAccessibilityTree, sentenceReach, tabIntoCopy } from './holdReach.mjs'
import { removalSitesCases } from './removalSitesCheck.mjs'

const formCenter = (page, selector) => page.evaluate((selector) => {
  const rect = document.querySelector(selector).getBoundingClientRect()
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}, selector)

const focusInForm = (page) => page.evaluate(() => document.getElementById('form').contains(document.activeElement))

// About 30 frames at 60 Hz: a copy that rebuilds on each frame's transitions
// rebuilds many times in it, where a poll of the settled state can fall
// between two builds and pass.
const HELD_STILL_MS = 500

const holdQuery = { land: 'author=1&region=1', detach: 'author=1&region=1', loss: 'author=1&region=1', transition: 'transition=1&region=1' }

/**
 * One exclusive hold, from the first scene draw to the end the case names:
 * landing, removal or renderer loss (transition lands). The release must give
 * back the form's state from before the hold.
 */
async function checkHold(browser, baseUrl, { engine, dpr, ending }) {
  const name = `hold ${ending} ${engine} @${dpr}x`
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&attach=later&${holdQuery[ending]}`)
  try {
    const before = await page.evaluate(() => window.elementSurfaceProof.formState())
    await attachDrawnCopy(page, name).catch(async (error) => {
      const builds = await page.evaluate(() => window.elementSurfaceProof.copyBuilds())
      await sleep(HELD_STILL_MS)
      const later = await page.evaluate(() => window.elementSurfaceProof.copyBuilds())
      assert.equal(later, builds, `${name}: the copy rebuilt though the form did not change, so the scene never drew it`)
      throw error
    })
    const [held] = await page.evaluate(() => window.elementSurfaceProof.holdChanges)
    assert.ok(held?.held, `${name}: the form was not held once the copy drew`)
    assert.equal(held.presentation, 'scene', `${name}: the form was hidden while the Surface presented ${held.presentation}, before the scene drew its copy`)
    const heldBuild = await page.evaluate(() => window.elementSurfaceProof.copyBuilds())
    await sleep(HELD_STILL_MS)
    assert.equal(await page.evaluate(() => window.elementSurfaceProof.copyBuilds()), heldBuild, `${name}: the held copy rebuilt though the form did not change`)

    const input = await formCenter(page, '#email')
    await page.mouse.click(input.x, input.y)
    const inScene = await page.evaluate(() => window.elementSurfaceProof.formPointerDowns)
    assert.equal(inScene, 0, `${name}: a click where the held form stands reached it ${inScene} times`)
    assert.equal(await focusInForm(page), false, `${name}: a click where the held form stands focused its field`)
    assert.equal(held.visibility, 'hidden', `${name}: the form still computed visibility ${held.visibility} once held`)
    assert.deepEqual({ inert: held.state.inert, ariaHidden: held.state.ariaHidden }, { inert: true, ariaHidden: 'true' }, `${name}: the held form stays in the accessibility tree`)
    const heldReach = await sentenceReach(page)
    assert.deepEqual(heldReach, { selected: 1, found: true }, `${name}: the held form's text was reached ${JSON.stringify(heldReach)}, where its copy stands in for it once`)
    const heldInAccessibilityTree = await sentenceInAccessibilityTree(page)
    const tabbed = await tabIntoCopy(page)
    assert.equal(tabbed, null, `${name}: Tab focused the copy's ${tabbed} while the form was held`)

    const releasedBefore = (await page.evaluate(() => window.elementSurfaceProof.holdChanges)).length
    if (ending === 'detach') await page.evaluate(() => window.elementSurfaceProof.detach())
    else if (ending === 'loss') assert.equal(await page.evaluate(() => window.elementSurfaceProof.loseDevice()), true, `${name}: no renderer to lose`)
    else await page.evaluate(() => window.elementSurfaceProof.land())
    await page.waitForFunction((count) => window.elementSurfaceProof.holdChanges.length > count, { timeout: 10_000 }, releasedBefore)
      .catch(() => assert.fail(`${name}: the form stayed held after the ${ending}`))
    const released = (await page.evaluate(() => window.elementSurfaceProof.holdChanges))[releasedBefore]
    assert.equal(released.held, false, `${name}: the hold changed but did not release`)
    assert.deepEqual(released.state, before, `${name}: the release did not give back the form's own state`)
    assert.equal(released.visibility, 'visible', `${name}: the released form still computed visibility ${released.visibility}`)
    const releasedReach = await sentenceReach(page)
    assert.deepEqual(releasedReach, { selected: 1, found: true }, `${name}: the released form's text was reached ${JSON.stringify(releasedReach)}, where the form alone holds it`)
    const releasedInAccessibilityTree = await sentenceInAccessibilityTree(page)

    if (ending === 'transition') {
      const releasedVisibility = await page.evaluate(() => window.elementSurfaceProof.releasedVisibility())
      assert.equal(releasedVisibility, 'visible', `${name}: a page hold released from a transition: all element left it computing ${releasedVisibility}`)
    }
    if (ending === 'land' || ending === 'transition') {
      await page.mouse.click(input.x, input.y)
      assert.ok(await page.evaluate(() => window.elementSurfaceProof.formPointerDowns) > 0, `${name}: a click on the landed form did not reach it`)
      assert.equal(await focusInForm(page), true, `${name}: a click on the landed form did not focus its field`)
    }
    const unexpected = ending === 'loss' ? errors.filter((error) => !/device|lost/i.test(error)) : errors
    assert.deepEqual(unexpected, [], `${name} errors: ${unexpected.join('; ')}`)
    return { heldAt: Math.round(held.at), released: ending, heldInAccessibilityTree, releasedInAccessibilityTree }
  } finally {
    await page.close()
  }
}

// The source cuts its store exact 100 ms after the box last moved (decisions.md #15).
const SETTLE_WAIT_MS = 500
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * A form whose field has focus when the copy draws: the hold moves focus off
 * it, then a change that shows nothing rebuilds the copy. The rebuilt copy
 * must still show the field's focus ring, pixel for pixel as the first copy.
 */
async function checkFocusRebuild(browser, baseUrl, { engine, dpr, label }) {
  const helper = await browser.newPage()
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&attach=later`)
  try {
    await page.focus('#email')
    await page.evaluate(() => window.elementSurfaceProof.cover(true))
    await attachDrawnCopy(page, label)
    assert.equal(await focusInForm(page), false, `${label}: the hold left focus in the form`)
    await sleep(SETTLE_WAIT_MS)
    const geometry = await formGeometry(page)
    const clip = clipAround(geometry)
    const shot = () => page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    const first = await shot()
    const firstBuild = await page.evaluate(() => window.elementSurfaceProof.copyBuilds())
    await page.evaluate(() => window.elementSurfaceProof.touch())
    await page.waitForFunction((build) => window.elementSurfaceProof.copyBuilds() !== build, { timeout: 10_000 }, firstBuild)
      .catch(() => assert.fail(`${label}: the copy did not rebuild after the form changed`))
    await waitForElementSurface(page, `${label} rebuild`, () => window.elementSurfaceProof.settled())
    await sleep(SETTLE_WAIT_MS)
    const [rebuilt] = await score(helper, [await shot()], geometry, clip, dpr, first)
    assert.equal(rebuilt.differing, 0, `${label}: the copy rebuilt during the hold differs from the focused copy on ${rebuilt.differing} of ${rebuilt.pixels} pixels (channel delta over ${CHANNEL_DELTA})`)
    const rebuiltReach = await sentenceReach(page)
    assert.deepEqual(rebuiltReach, { selected: 1, found: true }, `${label}: the copy rebuilt during the hold reached the form's text ${JSON.stringify(rebuiltReach)}, where it stands in for the form once`)
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { rebuiltDiffering: rebuilt.differing, rebuiltInAccessibilityTree: await sentenceInAccessibilityTree(page) }
  } finally {
    await helper.close()
    await page.close()
  }
}

/** Pixels of a screenshot that are not the page's white, read in the helper page. */
function inkedPixels(helper, png) {
  return helper.evaluate(async (data) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const canvas = new OffscreenCanvas(image.width, image.height)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    const { data: pixels } = ctx.getImageData(0, 0, image.width, image.height)
    let inked = 0
    for (let i = 0; i < pixels.length; i += 4) if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) < 245) inked++
    return inked
  }, png)
}

/**
 * A held form whose note sets its own `visibility: visible`, with the copy
 * drawn 400 px away: where the form stood, the page must show nothing of it.
 */
async function checkVisibleChild(browser, baseUrl, { engine, dpr, label }) {
  const helper = await browser.newPage()
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&attach=later&visibleChild=1&away=1`)
  try {
    const clip = clipAround(await formGeometry(page))
    const before = await inkedPixels(helper, await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false }))
    assert.ok(before > 0, `${label}: the form drew nothing before the hold, so the case tests nothing`)
    await attachDrawnCopy(page, label)
    const held = await inkedPixels(helper, await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false }))
    assert.equal(held, 0, `${label}: ${held} of the form's pixels still show where the held form stands (${before} before the hold)`)
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { inkedBefore: before, inkedHeld: held }
  } finally {
    await helper.close()
    await page.close()
  }
}

/**
 * Without html-in-canvas and without snapDOM the copy cannot draw, so the
 * ElementSurface must refuse and never hide the form.
 */
async function checkUndrawnHold(browser, baseUrl, { dpr, label }) {
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, 'engine=native&attach=later')
  try {
    await page.evaluate(() => window.elementSurfaceProof.attach())
    await page.waitForFunction(() => window.elementSurfaceProof.statuses.some((status) => status.reason), { timeout: 10_000 })
      .catch(() => assert.fail(`${label}: the copy that cannot draw reported no refusal`))
    await waitForElementSurface(page, `${label} settle`, () => window.elementSurfaceProof.settled())
    const proof = await page.evaluate(() => ({
      reason: window.elementSurfaceProof.statuses.find((status) => status.reason).reason,
      drew: window.elementSurfaceProof.presentations.includes('scene'),
      holdChanges: window.elementSurfaceProof.holdChanges.length,
    }))
    assert.equal(proof.drew, false, `${label}: a copy drew without a capture engine`)
    assert.equal(proof.holdChanges, 0, `${label}: the form was hidden though no copy drew (refusal ${proof.reason})`)
    const input = await formCenter(page, '#email')
    await page.mouse.click(input.x, input.y)
    assert.equal(await focusInForm(page), true, `${label}: a click on the unheld form did not focus its field`)
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { refused: proof.reason }
  } finally {
    await page.close()
  }
}

const flaggedHoldCases = ['native', 'snapdom'].flatMap((engine) => [1, 2].flatMap((dpr) => [
  ...['land', 'detach', 'loss', 'transition'].map((ending) => ({ label: `hold ${ending} ${engine} @${dpr}x`, engine, dpr, ending })),
  { label: `hold editable ${engine} @${dpr}x`, engine, dpr, editable: true },
  { label: `hold visible-child ${engine} @${dpr}x`, engine, dpr, visibleChild: true },
  { label: `hold focus-rebuild ${engine} @${dpr}x`, engine, dpr, focusRebuild: true },
  { label: `hold motion ${engine} @${dpr}x`, engine, dpr, motion: true },
  { label: `hold mixed-build ${engine} @${dpr}x`, engine, dpr, mixedBuild: true },
]))
// Only the native engine uploads a paint twice, so only it draws a paint whose second upload is still to come.
flaggedHoldCases.push(...[1, 2].map((dpr) => ({ label: `hold motion first-upload native @${dpr}x`, engine: 'native', dpr, firstUpload: true })))
// What a release does with an animation at its end is core's, the same for every engine and scale.
flaggedHoldCases.push({ label: 'hold motion-ends native @1x', engine: 'native', dpr: 1, motionEnds: true })

/** The cases a Chrome without CanvasDrawElement runs: snapDOM still holds, and nothing holds when no engine can copy. */
const noFlagHoldCases = [1, 2].flatMap((dpr) => [
  { label: `hold land snapdom no-flag @${dpr}x`, engine: 'snapdom', dpr, ending: 'land' },
  { label: `no-flag refusal @${dpr}x`, dpr, undrawn: true },
])

function runHoldCase(browser, baseUrl, options) {
  if (options.undrawn) return checkUndrawnHold(browser, baseUrl, options)
  if (options.editable) return checkEditableHold(browser, baseUrl, options)
  if (options.visibleChild) return checkVisibleChild(browser, baseUrl, options)
  if (options.focusRebuild) return checkFocusRebuild(browser, baseUrl, options)
  if (options.mixedBuild) return checkMixedBuild(browser, baseUrl, options)
  if (options.motionEnds) return checkHoldMotionEnds(browser, baseUrl, options)
  if (options.firstUpload) return checkHoldMotionFirstUpload(browser, baseUrl, { ...options, heldStillMs: HELD_STILL_MS })
  if (options.motion) return checkHoldMotion(browser, baseUrl, { ...options, heldStillMs: HELD_STILL_MS })
  return checkHold(browser, baseUrl, options)
}

async function withNoFlagChrome(chromePath, run) {
  const browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--disable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  })
  try {
    return await run(browser)
  } finally {
    await browser.close()
  }
}

/** The hold cases in `browser`, and the no-flag cases in a Chrome without CanvasDrawElement. */
export async function checkElementSurfaceHold(browser, chromePath, baseUrl) {
  const results = {}
  const failures = []
  const run = async (target, options) => {
    try {
      results[options.label] = await runHoldCase(target, baseUrl, options)
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
    }
  }
  for (const options of flaggedHoldCases) await run(browser, options)
  await withNoFlagChrome(chromePath, async (noFlag) => {
    for (const options of noFlagHoldCases) await run(noFlag, options)
  })
  assert.deepEqual(failures, [], `ElementSurface hold cases failed:\n${failures.join('\n')}`)
  return results
}

/** Throws unless `fault` names at least one hold or tracking case, and the failure they must show: a fault that names none passes with nothing judged. */
export function assertFaultNamesCases(name, fault) {
  assert.ok(fault.fails instanceof RegExp, `fault ${name} declares no failure its cases must show`)
  const labels = [...flaggedHoldCases, ...noFlagHoldCases, ...trackingCases, ...removalSitesCases].map((options) => options.label)
  assert.ok(labels.some((label) => fault.cases.test(label)), `fault ${name}: ${fault.cases} names none of the ${labels.length} hold and tracking cases`)
}

/**
 * Runs only the hold and tracking cases a served fault names; each must fail
 * with the failure the fault declares, or the run throws. A named case that
 * fails some other way, such as a page error or a timeout, does not show the
 * fault. The clean gate is what checks that the other cases pass.
 */
export async function checkHoldFault(browser, chromePath, baseUrl, name, fault) {
  assertFaultNamesCases(name, fault)
  const named = (options) => fault.cases.test(options.label)
  const outcomes = []
  const record = async (target, options) => {
    const failure = await runHoldCase(target, baseUrl, options).then(() => null, (error) => (error instanceof Error ? error.message : String(error)))
    outcomes.push({ label: options.label, failure })
  }
  for (const options of flaggedHoldCases.filter(named)) await record(browser, options)
  const noFlagCases = noFlagHoldCases.filter(named)
  if (noFlagCases.length) {
    await withNoFlagChrome(chromePath, async (noFlag) => {
      for (const options of noFlagCases) await record(noFlag, options)
    })
  }
  const tracked = [...trackingCases, ...removalSitesCases].filter(named)
  if (tracked.length) outcomes.push(...await runTrackingCases(browser, baseUrl, tracked))
  const missed = outcomes.filter((outcome) => !outcome.failure).map((outcome) => outcome.label)
  const unattributed = outcomes.filter((outcome) => outcome.failure && !fault.fails.test(outcome.failure)).map((outcome) => `${outcome.label}: ${outcome.failure}`)
  assert.deepEqual(missed, [], `fault ${name} (${fault.about}) passed cases it names`)
  assert.deepEqual(unattributed, [], `fault ${name} failed cases it names without the failure it declares, ${fault.fails}`)
  return Object.fromEntries(outcomes.map((outcome) => [outcome.label, outcome.failure]))
}
