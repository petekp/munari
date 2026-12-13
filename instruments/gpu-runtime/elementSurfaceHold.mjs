// ElementSurface hold check — what an exclusive ElementSurface does to its
// element (decisions.md #125). The form is hidden, inert and aria-hidden only
// once the scene draws the copy, nothing of it shows where it stood, even a
// descendant styled `visibility: visible`, a click there reaches nothing of it,
// a copy rebuilt while it is held keeps the focus ring the hold blurred,
// motion in the form lands where the scene's copy showed it,
// and landing, removal and renderer loss each give back the author's inline
// visibility, inert and aria-hidden exactly. A form that transitions every
// property is hidden in the hold's own task without rebuilding its copy,
// and a page hold released from such an element shows it in the release's
// own task. In a Chrome without
// CanvasDrawElement, snapDOM still holds and releases, and with no engine to
// copy the form, nothing hides it.
//
// sourcePatches.mjs serves a deliberate fault for each; GPU_RUNTIME_FAULT
// runs these cases alone and requires the ones the fault names to fail.

import assert from 'node:assert/strict'
import { launchChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { CHANNEL_DELTA, score } from './captureFidelityCheck.mjs'
import { attachDrawnCopy, clipAround, formGeometry, openElementSurface, waitForElementSurface } from './elementSurfaceCheck.mjs'
import { runTrackingCases } from './elementSurfaceTracking.mjs'

const formCenter = (page, selector) => page.evaluate((selector) => {
  const rect = document.querySelector(selector).getBoundingClientRect()
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}, selector)

const focusInForm = (page) => page.evaluate(() => document.getElementById('form').contains(document.activeElement))

// About 30 frames at 60 Hz: a copy that rebuilds on each frame's transitions
// rebuilds many times in it, where a poll of the settled state can fall
// between two builds and pass.
const HELD_STILL_MS = 500

const holdQuery = { land: 'author=1', detach: 'author=1', loss: 'author=1', transition: 'transition=1' }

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
    await attachDrawnCopy(page, name)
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
    return { heldAt: Math.round(held.at), released: ending }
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
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { rebuiltDiffering: rebuilt.differing }
  } finally {
    await helper.close()
    await page.close()
  }
}

// The fixture's bar travels this far in one cycle of this many ms (elementSurfaceFixture.tsx).
const BAR_TRAVEL_PX = 240
const BAR_PERIOD_MS = 2000
// A landed bar more than this from where the scene drew it: the pause lands
// on the frame after the hold (decisions.md #66), and two more frames cover a
// frame the headless compositor drops, 50 ms of the bar's travel. The faults
// miss by the bar's travel in HELD_STILL_MS or in the copy's age.
const BAR_SLACK_PX = (50 * BAR_TRAVEL_PX) / BAR_PERIOD_MS

/** The left edge, in CSS px of the page, of the fixture's red bar in a screenshot of `clip`; null when none shows. */
function barLeftIn(helper, png, clip, dpr) {
  return helper.evaluate(async (data, clip, dpr) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const canvas = new OffscreenCanvas(image.width, image.height)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    const { data: pixels } = ctx.getImageData(0, 0, image.width, image.height)
    let left = Infinity
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 150 && pixels[i + 1] < 100 && pixels[i + 2] < 100) left = Math.min(left, (i / 4) % image.width)
    }
    return left === Infinity ? null : clip.x + left / dpr
  }, png, clip, dpr)
}

/**
 * A form with a bar sliding inside it, held once its copy draws in the scene,
 * then landed, lifted and landed again twice, HELD_STILL_MS apart. Each landed
 * bar must stand where the scene drew it during that hold, not where the
 * page's bar ran on to while held.
 */
async function checkHoldMotion(browser, baseUrl, { engine, dpr, label }) {
  const helper = await browser.newPage()
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&motion=1`)
  try {
    const clip = clipAround(await formGeometry(page))
    const landings = []
    for (const lift of [0, 1, 2]) {
      if (lift > 0) {
        await sleep(HELD_STILL_MS)
        await page.evaluate(() => window.elementSurfaceProof.lift())
      }
      await page.waitForFunction(() => window.elementSurfaceProof.holdChanges.at(-1)?.held, { timeout: 10_000 })
        .catch(() => assert.fail(`${label}: the form was not held once the copy drew (lift ${lift})`))
      await sleep(HELD_STILL_MS)
      const drawn = await barLeftIn(helper, await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false }), clip, dpr)
      assert.notEqual(drawn, null, `${label}: the scene drew no bar during hold ${lift}`)
      await page.evaluate(() => window.elementSurfaceProof.land())
      await page.waitForFunction(() => window.elementSurfaceProof.holdChanges.at(-1)?.held === false, { timeout: 10_000 })
        .catch(() => assert.fail(`${label}: the form stayed held after landing (lift ${lift})`))
      const released = (await page.evaluate(() => window.elementSurfaceProof.holdChanges)).at(-1).barLeft
      assert.notEqual(released, null, `${label}: the page had no bar at release ${lift}`)
      const ahead = (((released - drawn) % BAR_TRAVEL_PX) + BAR_TRAVEL_PX) % BAR_TRAVEL_PX
      const off = ahead > BAR_TRAVEL_PX / 2 ? ahead - BAR_TRAVEL_PX : ahead
      assert.ok(Math.abs(off) <= BAR_SLACK_PX, `${label}: landing ${lift} put the bar ${off.toFixed(1)} px from where the scene drew it (${drawn.toFixed(1)} px)`)
      landings.push(Number(off.toFixed(1)))
    }
    assert.deepEqual(errors, [], `${label} errors: ${errors.join('; ')}`)
    return { landedOffPx: landings }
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
  { label: `hold visible-child ${engine} @${dpr}x`, engine, dpr, visibleChild: true },
  { label: `hold focus-rebuild ${engine} @${dpr}x`, engine, dpr, focusRebuild: true },
  { label: `hold motion ${engine} @${dpr}x`, engine, dpr, motion: true },
]))

/** The cases a Chrome without CanvasDrawElement runs: snapDOM still holds, and nothing holds when no engine can copy. */
const noFlagHoldCases = [1, 2].flatMap((dpr) => [
  { label: `hold land snapdom no-flag @${dpr}x`, engine: 'snapdom', dpr, ending: 'land' },
  { label: `no-flag refusal @${dpr}x`, dpr, undrawn: true },
])

function runHoldCase(browser, baseUrl, options) {
  if (options.undrawn) return checkUndrawnHold(browser, baseUrl, options)
  if (options.visibleChild) return checkVisibleChild(browser, baseUrl, options)
  if (options.focusRebuild) return checkFocusRebuild(browser, baseUrl, options)
  if (options.motion) return checkHoldMotion(browser, baseUrl, options)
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

/**
 * Runs the hold and tracking cases with a fault served; each case the fault
 * names must fail and the others must pass, or the run throws.
 */
export async function checkHoldFault(browser, chromePath, baseUrl, name, fault) {
  const outcomes = []
  const record = async (target, options) => {
    const failure = await runHoldCase(target, baseUrl, options).then(() => null, (error) => (error instanceof Error ? error.message : String(error)))
    outcomes.push({ label: options.label, named: fault.cases.test(options.label), failure })
  }
  for (const options of flaggedHoldCases) await record(browser, options)
  await withNoFlagChrome(chromePath, async (noFlag) => {
    for (const options of noFlagHoldCases) await record(noFlag, options)
  })
  for (const { label, failure } of await runTrackingCases(browser, baseUrl)) outcomes.push({ label, named: fault.cases.test(label), failure })
  const missed = outcomes.filter((outcome) => outcome.named && !outcome.failure).map((outcome) => outcome.label)
  const spilled = outcomes.filter((outcome) => !outcome.named && outcome.failure).map((outcome) => `${outcome.label}: ${outcome.failure}`)
  assert.deepEqual(missed, [], `fault ${name} (${fault.about}) passed cases it names`)
  assert.deepEqual(spilled, [], `fault ${name} failed cases it does not name`)
  return Object.fromEntries(outcomes.filter((outcome) => outcome.named).map((outcome) => [outcome.label, outcome.failure]))
}
