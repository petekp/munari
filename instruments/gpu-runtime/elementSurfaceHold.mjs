// ElementSurface hold check — what an exclusive ElementSurface does to its
// element (decisions.md #125). The form is hidden, inert and aria-hidden only
// once the scene draws the copy, a click where it stood reaches nothing of it,
// and landing, removal and renderer loss each give back the author's inline
// visibility, inert and aria-hidden exactly. A form that transitions every
// property is hidden in the hold's own task, and a page hold released from
// such an element shows it in the release's own task. In a Chrome without
// CanvasDrawElement, snapDOM still holds and releases, and with no engine to
// copy the form, nothing hides it.
//
// sourcePatches.mjs serves a deliberate fault for each; GPU_RUNTIME_FAULT
// runs these cases alone and requires the ones the fault names to fail.

import assert from 'node:assert/strict'
import puppeteer from 'puppeteer-core'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { drawnCopy, openElementSurface, waitForElementSurface } from './elementSurfaceCheck.mjs'

const formCenter = (page, selector) => page.evaluate((selector) => {
  const rect = document.querySelector(selector).getBoundingClientRect()
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}, selector)

const focusInForm = (page) => page.evaluate(() => document.getElementById('form').contains(document.activeElement))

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
    await page.evaluate(() => window.elementSurfaceProof.attach())
    await drawnCopy(page, name)
    const [held] = await page.evaluate(() => window.elementSurfaceProof.holdChanges)
    assert.ok(held?.held, `${name}: the form was not held once the copy drew`)
    assert.equal(held.presentation, 'scene', `${name}: the form was hidden while the Surface presented ${held.presentation}, before the scene drew its copy`)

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

const flaggedHoldCases = ['native', 'snapdom'].flatMap((engine) => [1, 2].flatMap((dpr) =>
  ['land', 'detach', 'loss', 'transition'].map((ending) => ({ label: `hold ${ending} ${engine} @${dpr}x`, engine, dpr, ending }))))

/** The cases a Chrome without CanvasDrawElement runs: snapDOM still holds, and nothing holds when no engine can copy. */
const noFlagHoldCases = [1, 2].flatMap((dpr) => [
  { label: `hold land snapdom no-flag @${dpr}x`, engine: 'snapdom', dpr, ending: 'land' },
  { label: `no-flag refusal @${dpr}x`, dpr, undrawn: true },
])

const runHoldCase = (browser, baseUrl, options) => (options.undrawn ? checkUndrawnHold(browser, baseUrl, options) : checkHold(browser, baseUrl, options))

async function withNoFlagChrome(chromePath, run) {
  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--disable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      ...(process.env.CI ? ['--no-sandbox'] : []),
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
 * Runs the hold cases with a fault served; each case the fault names must
 * fail and the others must pass, or the run throws.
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
  const missed = outcomes.filter((outcome) => outcome.named && !outcome.failure).map((outcome) => outcome.label)
  const spilled = outcomes.filter((outcome) => !outcome.named && outcome.failure).map((outcome) => `${outcome.label}: ${outcome.failure}`)
  assert.deepEqual(missed, [], `fault ${name} (${fault.about}) passed cases it names`)
  assert.deepEqual(spilled, [], `fault ${name} failed cases it does not name`)
  return Object.fromEntries(outcomes.filter((outcome) => outcome.named).map((outcome) => [outcome.label, outcome.failure]))
}
