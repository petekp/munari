// Copy lag check — when an element changes faster than a copy of it can
// finish, the scene keeps the last finished copy, the status says the copy is
// behind, and the next finished copy clears it; no frame waits for a copy
// (decisions/element-copy.md #123).
//
// The lag grid's copy takes longer than a frame to build, and `churn`
// changes one cell's color on every frame, so each build starts over. On both
// bindings (an ElementSurface in /gpu, and a live `useElementCapture` drawn
// by a root canvas), the check asks for:
// - one build of the grid finished, and none running or queued, once the page
//   is quiet: a second build of the unchanged grid can finish at the start of
//   the churn, and its snapDOM capture is one task that holds every frame for
//   1.5–1.8 s on m2;
// - `copyBehind` raised within RAISE_BOUND_MS of the first change;
// - no copy finished in the CHURN_MS after it rose, so the case tested lag at
//   all;
// - the canvas pixels where the copy draws unchanged, and the copy still on
//   show (the ElementSurface stays in the scene, the capture stays 'ready');
// - `copyBehind` cleared, with a new copy, after the last change. How long
//   that takes is one build of the grid, which follows the runner's speed,
//   so the check bounds only its wait;
// - the scene holding the new copy in the task the status cleared: an
//   ElementSurface's canvas draws the churned cell's last color there, and a
//   capture's frame is newer than the frame it had as the status rose.
//
// The `once` cases change the settled grid once instead, at DPR 1 on both
// bindings and engines. Nothing restarts that change's build, so they ask
// that the change itself raised the status within RAISE_BOUND_MS, and that
// it cleared with a new copy the scene holds. In one build of the grid the
// status rising is all the scene can show of the change.
//
// sourcePatches.mjs serves a deliberate fault for each: `first-copy-rebuilt`
// (from copyPlacementFaults.mjs) starts the follower's first build before the
// size observer's first report, which then builds the grid again, `behind-unreported`
// drops the follower's restart signal, `behind-kept` never clears the status,
// `behind-drops-copy` sends an ElementSurface back to its page while behind,
// `capture-behind-unwired` leaves the root binding's status unwired, and
// `behind-cleared-at-landing` and `capture-behind-cleared-at-landing` clear
// the status as the copy lands, before the scene holds it, and
// `behind-only-on-restart` raises it only from a build that started over,
// which the `once` cases' change never does.

import assert from 'node:assert/strict'
import { CAPTURE_FIXTURE } from './captureFidelityCheck.mjs'
import { attachDrawnCopy, clipAround, openElementSurface } from './elementSurfaceCheck.mjs'

// The change raises the status in its own task, and the first build after a
// churned change starts over at the next frame's change, a few frames in; 30
// frames at 60 Hz leaves room for a busy headless runner.
const RAISE_BOUND_MS = 500
// Long enough for many build restarts: a copy finished in it means the grid
// did not outrun the copy.
const CHURN_MS = 1_000
// A frame gap this long means the page is still working; RAISE_BOUND_MS
// leaves room for a few such gaps, not for a raster that runs through it.
const QUIET_FRAME_MS = 100
// One build of the lag grid on a slow runner: CI's SwiftShader runner took
// 2.0–2.6 s on native and over 4 s on snapDOM (run 49057216513), m2 under 1.1 s.
const CLEAR_WAIT_MS = 20_000
// A channel of the churned cell's drawn color may differ from its own by this
// much: the cell is opaque and drawn at the page's own scale, so only sRGB
// rounding separates them.
const CELL_COLOR_TOLERANCE = 8

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Waits for CHURN_MS in which no copy finished and no frame came more than
 * QUIET_FRAME_MS after the last, that ends with no build running or queued:
 * a page still working delays the churn's frames and the restart that raises
 * the status, and a build yields between 4 ms slices, so the frames alone
 * pass while it runs. In 53 runs of lag snapdom @2x on m2 (2026-12-14) that
 * waited for the frames alone, 6 rose 1.8–1.9 s late, and in the two traced
 * a second build of the first copy was still running at the churn.
 */
async function copiesSettled(page, name, proof) {
  for (let tries = 0; tries < 10; tries++) {
    const quiet = await page.evaluate(async (proof, windowMs, quietFrameMs) => {
      const builds = window[proof].copyBuilds()
      let last = performance.now()
      let longest = 0
      const end = last + windowMs
      await new Promise((resolve) => {
        const tick = (now) => {
          longest = Math.max(longest, now - last)
          last = now
          if (now < end) requestAnimationFrame(tick)
          else resolve()
        }
        requestAnimationFrame(tick)
      })
      return window[proof].copyBuilds() === builds && longest <= quietFrameMs && !window[proof].copyQueued()
    }, proof, CHURN_MS, QUIET_FRAME_MS)
    if (quiet) return
  }
  throw new Error(`${name}: the page kept building copies or holding frames with nothing changing it`)
}

async function shownCopy(page, name, proof) {
  const shown = await page.evaluate((proof) => window[proof].copyBuilds(), proof)
  assert.notEqual(shown, '', `${name}: no copy was on show once the canvas drew it`)
}

const lastBehind = (changes) => changes.at(-1)?.behind ?? false

/**
 * Runs the churn on `page` through `proof`, the fixture's global, or changes
 * the grid once when `once`, and asserts the law. An ElementSurface's copy is
 * on show while it is in the scene with no refusal; a capture's while its
 * status is 'ready'.
 */
async function changeAndRecover(page, name, proof, clip, once) {
  await copiesSettled(page, name, proof)
  const built = await page.evaluate((proof) => window[proof].copiesBuilt, proof)
  assert.equal(built, 1, `${name}: the grid's first copy was built again though nothing changed it (${built} builds finished)`)
  const read = () => page.evaluate((proof) => {
    const p = window[proof]
    const showing = proof === 'elementSurfaceProof'
      ? p.presentations.at(-1) === 'scene' && p.statuses.at(-1)?.reason === null
      : p.status?.status === 'ready'
    return { changes: [...p.behindChanges], builds: p.copyBuilds(), showing }
  }, proof)
  const shot = () => page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
  const before = await read()
  assert.deepEqual(before.changes, [], `${name}: copyBehind changed before the grid did`)
  assert.ok(before.showing, `${name}: the copy was not on show before the grid changed`)
  const startedAt = await page.evaluate((proof, once) => {
    if (once) window[proof].changeOnce()
    else window[proof].churn(true)
    return performance.now()
  }, proof, once)
  const raised = await page.waitForFunction((proof) => window[proof].behindChanges.some((change) => change.behind), { timeout: RAISE_BOUND_MS * 4 }, proof)
    .then(() => true, () => false)
  try {
    assert.ok(raised, `${name}: copyBehind was never raised while the grid changed ${once ? 'once' : 'on every frame'}`)
    const raisedAt = await page.evaluate((proof) => window[proof].behindChanges.find((change) => change.behind).at, proof)
    assert.ok(raisedAt - startedAt <= RAISE_BOUND_MS, `${name}: copyBehind was raised ${Math.round(raisedAt - startedAt)} ms after the grid ${once ? 'changed' : 'began changing'}, over ${RAISE_BOUND_MS} ms`)
    if (!once) await churnOutrunsCopy(name, read, shot)
  } finally {
    if (!once) await page.evaluate((proof) => window[proof].churn(false), proof)
  }
  const stoppedAt = await page.evaluate(() => performance.now())
  const cleared = await page.waitForFunction((proof) => window[proof].behindChanges.at(-1)?.behind === false, { timeout: CLEAR_WAIT_MS }, proof)
    .then(() => true, () => false)
  assert.ok(cleared, `${name}: copyBehind stayed raised after the grid stopped changing`)
  const after = await read()
  const clearedIn = after.changes.at(-1).at - stoppedAt
  assert.notEqual(after.builds, before.builds, `${name}: copyBehind cleared with no new copy`)
  assert.ok(after.showing, `${name}: the copy was not on show after it caught up`)
  assertSceneCaughtUp(name, after.changes.find((change) => change.behind).scene, after.changes.at(-1).scene)
  return { raisedInMs: Math.round(after.changes.find((change) => change.behind).at - startedAt), clearedInMs: Math.round(clearedIn) }
}

/** Through CHURN_MS of churn, the copy stayed on show and behind, no copy finished, and its pixels did not change. */
async function churnOutrunsCopy(name, read, shot) {
  const atRaise = await read()
  const shownPng = await shot()
  await sleep(CHURN_MS)
  const during = await read()
  const duringPng = await shot()
  // `builds` lists the copy roots in the page, so a copy that leaves the scene
  // changes it as a finished copy does. Asked first, the build check would
  // name a dropped copy as a case that tests nothing.
  assert.ok(during.showing, `${name}: the copy left the scene while it was behind`)
  assert.equal(during.builds, atRaise.builds, `${name}: a copy finished while the grid changed on every frame, so the grid did not outrun the copy and the case tests nothing`)
  assert.equal(lastBehind(during.changes), true, `${name}: copyBehind cleared while no copy finished`)
  assert.ok(duringPng === shownPng, `${name}: the pixels where the copy draws changed while no copy finished`)
}

/** The scene held the new copy in the task the status cleared, against what it held as the status rose. */
function assertSceneCaughtUp(name, atRaise, atClear) {
  if ('frameRevision' in atClear) {
    assert.ok(atClear.frameRevision !== null && atClear.frameRevision > (atRaise.frameRevision ?? -1),
      `${name}: the capture's frame was no newer as copyBehind cleared than as it rose (revision ${atRaise.frameRevision} then ${atClear.frameRevision})`)
    return
  }
  const { drawn, wanted } = atClear
  const caughtUp = wanted.length === 3 && drawn[3] === 255 && wanted.every((channel, index) => Math.abs(channel - (drawn[index] ?? -1000)) <= CELL_COLOR_TOLERANCE)
  assert.ok(caughtUp, `${name}: the scene still drew an older copy as copyBehind cleared (the churned cell drew rgba(${drawn.join(', ')}), its last color is rgb(${wanted.join(', ')}))`)
}

async function checkSurfaceLag(browser, baseUrl, { engine, dpr, once }) {
  const name = `lag ${engine}${once ? ' once' : ''} @${dpr}x`
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&attach=later&lag=1`)
  try {
    await page.evaluate(() => window.elementSurfaceProof.cover(true))
    await attachDrawnCopy(page, name)
    await shownCopy(page, name, 'elementSurfaceProof')
    const slot = await page.evaluate(() => { const r = document.getElementById('form').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })
    const result = await changeAndRecover(page, name, 'elementSurfaceProof', clipAround({ slot }), once)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return result
  } finally {
    await page.close()
  }
}

async function checkCaptureLag(browser, baseUrl, { engine, dpr, once }) {
  const name = `lag capture ${engine}${once ? ' once' : ''} @${dpr}x`
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`) })
  try {
    await page.bringToFront()
    await page.setViewport({ width: 800, height: 600, deviceScaleFactor: dpr })
    await page.goto(`${baseUrl}${CAPTURE_FIXTURE}?kind=lag&engine=${engine}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.copyLagProof?.status?.status === 'ready' && window.copyLagProof.drawnRevision > 0, { timeout: 20_000 })
    await shownCopy(page, name, 'copyLagProof')
    await sleep(CHURN_MS)
    const clip = await page.evaluate(() => { const r = document.getElementById('lag-view').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })
    const result = await changeAndRecover(page, name, 'copyLagProof', clip, once)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return result
  } finally {
    await page.close()
  }
}

/** Lag on both bindings and engines at scale 1 and 2, and one change at scale 1, each a case a served fault can name. */
export const lagCases = ['native', 'snapdom'].flatMap((engine) => [
  ...[1, 2].flatMap((dpr) => [
    { label: `lag ${engine} @${dpr}x`, run: (browser, baseUrl) => checkSurfaceLag(browser, baseUrl, { engine, dpr, once: false }) },
    { label: `lag capture ${engine} @${dpr}x`, run: (browser, baseUrl) => checkCaptureLag(browser, baseUrl, { engine, dpr, once: false }) },
  ]),
  { label: `lag ${engine} once @1x`, run: (browser, baseUrl) => checkSurfaceLag(browser, baseUrl, { engine, dpr: 1, once: true }) },
  { label: `lag capture ${engine} once @1x`, run: (browser, baseUrl) => checkCaptureLag(browser, baseUrl, { engine, dpr: 1, once: true }) },
])
