// ElementSurface tracking check — an attached ElementSurface follows its
// element and, once nothing changes, costs the page nothing (decisions.md
// #124).
//
// Idle: after the copy draws and the Surface settles, over a 2 s window the
// canvas draws no frame, the copy is not rebuilt, and every animation-frame
// callback comes from the shared placement observer, at most one a frame.
// That observer reads placements each frame because a layout shift moves a
// slot with no event to report it (decisions/surface.md #42); on m2 (Chrome
// 159, 2026-12-12) it was the page's only callback at rest, 120 in 2 s. A
// wrapper installed before any page script counts each callback by the
// module that asked for it, so the count before the window must be
// positive, or the wrapper counts nothing.
//
// Resize: a spacer beside the form narrows by half a CSS pixel, so the form
// grows with no change inside it or on an ancestor; only a ResizeObserver
// sees it. The copy drawn after that must match a copy first built at the
// grown size, at scale 1 and 2, and at scale 1 the page's pixels as well.
// Emulated device scale snaps page content to CSS pixels while the copy keeps
// device pixels, so at scale 2 the copy is held to a fresh copy, not the page.
//
// sourcePatches.mjs serves a deliberate fault for each: `idle-poll`
// runs an animation-frame loop beside the copy follower, and `resize-unfollowed` drops the
// copy follower's ResizeObserver.

import assert from 'node:assert/strict'
import { CHANNEL_DELTA, score } from './captureFidelityCheck.mjs'
import { lagCases } from './copyLagCheck.mjs'
import { elementChangeCases } from './elementSurfaceChangeCheck.mjs'
import { attachDrawnCopy, clipAround, formGeometry, openElementSurface, waitForElementSurface } from './elementSurfaceCheck.mjs'

const IDLE_WINDOW_MS = 2_000
// Long enough for the copy follower's next frame, a build and its upload.
const FOLLOW_WAIT_MS = 1_000
// The source cuts its store exact 100 ms after the box last moved (decisions.md #15).
const SETTLE_WAIT_MS = 500

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The module the shared placement observer lives in: its per-frame read is the one callback allowed at rest. */
const PLACEMENT_OBSERVER = 'surfacePlacement'

/** Counts every animation-frame callback the page runs, by the module that asked for it, and the frames they ran in. */
const countFrameCallbacks = (page) => page.evaluateOnNewDocument(() => {
  const request = window.requestAnimationFrame.bind(window)
  window.__frameCallbacks = {}
  window.__frameTimes = new Set()
  window.requestAnimationFrame = (callback) => {
    const caller = (new Error().stack ?? '').split('\n')[2] ?? ''
    const module = /\/([\w.-]+?)\.(?:tsx?|m?js)\b/.exec(caller)?.[1] ?? 'unknown'
    return request((time) => {
      window.__frameCallbacks[module] = (window.__frameCallbacks[module] ?? 0) + 1
      window.__frameTimes.add(time)
      callback(time)
    })
  }
})

/** Callbacks per module between two counts. */
const callbacksBetween = (before, after) => Object.fromEntries(
  Object.entries(after).map(([module, count]) => [module, count - (before[module] ?? 0)]).filter(([, count]) => count > 0),
)

async function checkIdle(browser, baseUrl, { engine, dpr }) {
  const name = `idle ${engine} @${dpr}x`
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&attach=later`, { beforeLoad: countFrameCallbacks })
  try {
    await attachDrawnCopy(page, name)
    await sleep(SETTLE_WAIT_MS)
    await waitForElementSurface(page, `${name} settle`, () => window.elementSurfaceProof.settled())
    const read = () => page.evaluate(() => ({
      callbacks: { ...window.__frameCallbacks },
      frames: window.__frameTimes.size,
      renders: window.elementSurfaceProof.stats().renderCount,
      builds: window.elementSurfaceProof.copyBuilds(),
    }))
    const before = await read()
    await sleep(IDLE_WINDOW_MS)
    const after = await read()
    assert.ok(Object.keys(before.callbacks).length > 0, `${name}: the counter saw no animation-frame callback while the copy drew, so it counts nothing`)
    const callbacks = callbacksBetween(before.callbacks, after.callbacks)
    const frames = after.frames - before.frames
    const renders = after.renders - before.renders
    const { [PLACEMENT_OBSERVER]: placementReads = 0, ...others } = callbacks
    assert.deepEqual(others, {}, `${name}: the page at rest ran animation-frame callbacks beyond the placement observer over ${IDLE_WINDOW_MS} ms (${renders} draws)`)
    assert.ok(placementReads <= frames, `${name}: the placement observer ran ${placementReads} callbacks in ${frames} frames`)
    assert.equal(renders, 0, `${name}: the canvas drew ${renders} frames at rest`)
    assert.equal(after.builds, before.builds, `${name}: the copy was rebuilt at rest`)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return { idleCallbacks: callbacks, idleFrames: frames, idleRenders: renders }
  } finally {
    await page.close()
  }
}

/** The copy of the form as the canvas draws it, over a cover that hides the form. */
async function drawnCopy(browser, baseUrl, { engine, dpr, grown, name }) {
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&attach=later&resizer=1${grown ? '&grown=1' : ''}`)
  try {
    const startGeometry = await formGeometry(page)
    const pagePng = grown ? await page.screenshot({ encoding: 'base64', clip: clipAround(startGeometry), captureBeyondViewport: false }) : null
    await page.evaluate(() => window.elementSurfaceProof.cover(true))
    await attachDrawnCopy(page, name)
    if (!grown) {
      await page.evaluate(() => window.elementSurfaceProof.grow())
      await sleep(FOLLOW_WAIT_MS)
      await waitForElementSurface(page, `${name} follow`, () => window.elementSurfaceProof.settled())
    }
    await sleep(SETTLE_WAIT_MS)
    const geometry = await formGeometry(page)
    const copyPng = await page.screenshot({ encoding: 'base64', clip: clipAround(geometry), captureBeyondViewport: false })
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return { geometry, startGeometry, copyPng, pagePng }
  } finally {
    await page.close()
  }
}

async function checkResize(browser, helper, baseUrl, { engine, dpr }) {
  const name = `resize ${engine} @${dpr}x`
  const followed = await drawnCopy(browser, baseUrl, { engine, dpr, grown: false, name: `${name} followed` })
  const fresh = await drawnCopy(browser, baseUrl, { engine, dpr, grown: true, name: `${name} fresh` })
  const grewBy = followed.geometry.slot.w - followed.startGeometry.slot.w
  assert.equal(grewBy, 0.5, `${name}: the form grew by ${grewBy} px, not half a pixel, so the case tests nothing`)
  assert.deepEqual(followed.geometry, fresh.geometry, `${name}: the grown form lies elsewhere than a form loaded grown`)
  const clip = clipAround(fresh.geometry)
  const [againstFresh] = await score(helper, [followed.copyPng], fresh.geometry, clip, dpr, fresh.copyPng)
  assert.equal(againstFresh.differing, 0, `${name}: the copy that followed the resize differs from a copy built at the grown size on ${againstFresh.differing} of ${againstFresh.pixels} pixels (channel delta over ${CHANNEL_DELTA})`)
  const result = { grewBy, againstFresh: againstFresh.differing }
  if (dpr === 1) {
    const [againstPage] = await score(helper, [followed.copyPng], fresh.geometry, clip, dpr, fresh.pagePng)
    assert.equal(againstPage.differing, 0, `${name}: the copy that followed the resize differs from the page on ${againstPage.differing} of ${againstPage.pixels} pixels`)
    result.againstPage = againstPage.differing
  }
  return result
}

/** Idle, resize, lag and element changes on both engines at scale 1 and 2, each a case a served fault can name. */
export const trackingCases = [
  ...['native', 'snapdom'].flatMap((engine) => [1, 2].flatMap((dpr) => [
    { label: `idle ${engine} @${dpr}x`, run: (browser, baseUrl) => checkIdle(browser, baseUrl, { engine, dpr }) },
    { label: `resize ${engine} @${dpr}x`, run: (browser, baseUrl, helper) => checkResize(browser, helper, baseUrl, { engine, dpr }) },
  ])),
  ...lagCases,
  ...elementChangeCases,
]

/** Runs `cases` with one helper page for scoring; returns each case's result or failure message. */
export async function runTrackingCases(browser, baseUrl, cases = trackingCases) {
  const helper = await browser.newPage()
  try {
    const outcomes = []
    for (const { label, run } of cases) {
      const outcome = await run(browser, baseUrl, helper).then((result) => ({ label, result, failure: null }), (error) => ({ label, result: null, failure: error instanceof Error ? error.message : String(error) }))
      outcomes.push(outcome)
    }
    return outcomes
  } finally {
    await helper.close()
  }
}

export async function checkElementSurfaceTracking(browser, baseUrl) {
  const outcomes = await runTrackingCases(browser, baseUrl)
  const failures = outcomes.filter((outcome) => outcome.failure).map((outcome) => outcome.failure)
  assert.deepEqual(failures, [], `ElementSurface tracking cases failed:\n${failures.join('\n')}`)
  return Object.fromEntries(outcomes.map((outcome) => [outcome.label, outcome.result]))
}
