// Chrome CDP scroll-sync gate — verifies compositor-locked WebGPU canvas
// windowing (`?mode=window`) stays within 3px of DOM across fast wheel scroll
// and re-anchoring, while fixed-canvas mode (`?mode=fixed`) fails the check.
// `?mode=nested` puts the same grid in an `overflow: auto` scroller, where
// residency must still wake Surfaces before they enter view (decisions.md #86).
// The `element-` modes run the same three layouts with each card drawn by an
// exclusive ElementSurface (decisions.md #124, #125); `element-fixed` lifts
// the placement refusal through a served patch, so its copies must trail.
// The recording ends at a page frame and must show every page frame of the
// scroll, so a recorder that skipped the worst frame cannot pass the lag check.
// `?effects=` counts the frames a short scroll of a long page draws: a custom
// material that reads nothing of the canvas's place must draw no more than plain
// Surfaces. One that reads the key light, and any onFrame, must draw on each
// step (decisions/canvas-frames.md #153). scrollDraws.mjs checks the rest of
// that rule on both bindings, with each part of it taken out once.
// raisedCards.mjs holds cards above the page, which must not jump against it
// (decisions/canvas-frames.md #151). GPU_SCROLL_SYNC_FAULT plants the fault of
// faults.mjs, and the run then makes only that case.
// scrollRecorder.mjs says how the recording keeps every page frame.

import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { IncompleteScreencastError, requirePageFrameSpan } from '../screencastCoverage.ts'
import { scoreScreencast } from '../screencastRecording.ts'
import { failureOf, writeFaultReport } from '../faultReport.mjs'
import { waitForCanvasSettle } from '../gpuSettle.mjs'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { faultGate, RAISED_CASE } from './faults.mjs'
import { assertCardsHold, measureRaisedCards } from './raisedCards.mjs'
import { checkScrollDraws } from './scrollDraws.mjs'
import { createScrollRecorder, PICTURE_PATH } from './scrollRecorder.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { createStripeLagScorer, verifyStripeFrames } from './stripeScore.ts'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const recorder = createScrollRecorder()

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const strict = process.env.STRICT_CAPABILITY === '1'
const fault = process.env.GPU_SCROLL_SYNC_FAULT || null
if (fault && !Object.hasOwn(faultGate.faults, fault)) throw new Error(`GPU_SCROLL_SYNC_FAULT must be one of ${Object.keys(faultGate.faults).join(', ')}, not ${fault}`)
const MAX_WINDOW_LAG_PX = 3
const MIN_FAULT_LAG_PX = 6

const VIEWPORT = { width: 1280, height: 800, deviceScaleFactor: 2 }

async function runMode(browser, baseUrl, mode) {
  // A fixed canvas is the deliberate fault: its stripes are scored for lag, not required.
  const faulted = mode.endsWith('fixed')
  const recording = await recorder.openPage(browser)
  const { page } = recording
  const errors = []
  page.on('pageerror', (e) => {
    console.error('[scroll-probe pageerror]', e)
    errors.push(`pageerror: ${String(e)}`)
  })
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      console.error('[scroll-probe console.error]', msg.text())
      errors.push(`console: ${msg.text()}`)
    }
  })
  await page.setViewport(VIEWPORT)
  await page.goto(`${baseUrl}/__scroll-probe__.html?mode=${mode}`, { waitUntil: 'load' })
  await page.waitForFunction(
    () => document.querySelectorAll('canvas').length >= 1,
    { timeout: 10_000 },
  )
  const hasNative = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
  if (strict) assert.equal(hasNative, true, 'STRICT_CAPABILITY=1 requires HTML-in-canvas support')

  // Wait until the first GPU frame finishes drawing and the page hides what it stands in for.
  await page.waitForFunction(
    () => {
      const stats = window.__scrollProbeStats()
      return stats.heldNodes === 24 && stats.firstHidden
    },
    { timeout: 10_000 },
  ).catch(async () => {
    const stats = await page.evaluate(() => window.__scrollProbeStats())
    assert.fail(`${mode}: the first card was not hidden behind its GPU copy within 10 s (${JSON.stringify({ heldNodes: stats.heldNodes, firstHidden: stats.firstHidden, elementStatuses: stats.elementStatuses })})`)
  })
  await sleep(150)

  const initialState = await page.evaluate(() => {
    const c = [...document.querySelectorAll('canvas')].find((el) => el.style.zIndex === '10')
    const r = c.getBoundingClientRect()
    const stats = window.__scrollProbeStats()
    window.__scrollProbeWatch = { barePopInFrames: 0, running: true }
    const step = () => {
      if (!window.__scrollProbeWatch?.running) return
      if (window.__scrollProbeStats().visibleBareDom > 0) window.__scrollProbeWatch.barePopInFrames++
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
    return {
      width: r.width,
      height: r.height,
      activeSources: stats.activeSources,
    }
  })

  const { scored, scrollStartFrame, scrollEndFrame } = await recording.recordScroll({
    steps: 22,
    deltaY: 110,
    score: (capture) => scoreScreencast(page, capture, {
      context: { width: VIEWPORT.width, height: VIEWPORT.height, edgeAllowance: faulted ? 0 : MAX_WINDOW_LAG_PX },
      createScorer: createStripeLagScorer,
    }),
  })
  try {
    requirePageFrameSpan(scored.rows.map((row) => row.pageFrame), scrollStartFrame, scrollEndFrame)
  } catch (error) {
    await recording.close()
    throw error
  }

  const endState = await page.evaluate(() => {
    const c = [...document.querySelectorAll('canvas')].find((el) => el.style.zIndex === '10')
    const r = c.getBoundingClientRect()
    window.__scrollProbeWatch.running = false
    const scroller = document.querySelector('[data-scroll-root]')
    return {
      scrollY: scroller ? scroller.scrollTop : window.scrollY,
      canvasHeight: r.height,
      transform: c.style.transform,
      barePopInFrames: window.__scrollProbeWatch.barePopInFrames,
    }
  })

  // Measure reversal allocation thrash across a -240px -> +240px scroll reversal inside the 320px deadband.
  await page.evaluate(() => {
    let prev = new Set(window.__scrollProbeStats().labels)
    const state = { running: true, transitions: 0 }
    window.__scrollProbeReversal = state
    const sample = () => {
      if (!state.running) return
      const curr = new Set(window.__scrollProbeStats().labels)
      for (const label of curr) {
        if (!prev.has(label)) state.transitions++
      }
      for (const label of prev) {
        if (!curr.has(label)) state.transitions++
      }
      prev = curr
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel({ deltaY: -60 })
    await sleep(20)
  }
  await sleep(80)
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel({ deltaY: 60 })
    await sleep(20)
  }
  await sleep(120)
  const reversalTransitions = await page.evaluate(() => {
    const state = window.__scrollProbeReversal
    if (state) state.running = false
    return state?.transitions ?? 0
  })

  assert.deepEqual(errors, [], `${mode}: unexpected browser errors: ${errors.join('; ')}`)
  assert.ok(endState.scrollY >= 2000, `${mode}: expected scrollY >= 2000, got ${endState.scrollY}`)

  const stripes = verifyStripeFrames(scored.rows, faulted ? 'fixed' : mode, MAX_WINDOW_LAG_PX)
  await recording.close()
  return {
    mode,
    ...stripes,
    scrollY: endState.scrollY,
    initialActiveSources: initialState.activeSources,
    barePopInFrames: endState.barePopInFrames,
    reversalTransitions,
    initialCanvasHeight: initialState.height,
    endCanvasHeight: endState.canvasHeight,
    endTransform: endState.transform,
  }
}

const REDRAW_SCROLL_STEPS = 8
const REDRAW_SCROLL_STEP_PX = 25
// The rows run no animation, so a canvas still drawing after 60 frames at the
// 100 ms frame step cap (decisions.md #114) never settles.
const REDRAW_SETTLE_BUDGET_MS = 6000
// A scroll of plain Surfaces draws the paint the scroll caused and its trailing
// upload (decisions.md #60); a third frame is a claim's end asking for a frame
// the frame that ended it already drew (decisions.md #127).
const PLAIN_SCROLL_FRAMES = 2

async function countScrollRedraws(browser, baseUrl, effects) {
  const recording = await recorder.openPage(browser)
  const { page } = recording
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e)}`))
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`) })
  await page.setViewport(VIEWPORT)
  await page.goto(`${baseUrl}/__scroll-probe__.html?mode=window&effects=${effects}`, { waitUntil: 'load' })
  await page.waitForFunction(() => {
    const slots = document.querySelectorAll('[data-gpu-page-slot]')
    return slots.length === 3 && [...slots].every((slot) => getComputedStyle(slot).visibility === 'hidden')
  }, { timeout: 10_000 })
  const readHost = () => page.evaluate(() => window.__scrollProbeHost())
  await waitForCanvasSettle(page, readHost, `effects=${effects} before the scroll`, REDRAW_SETTLE_BUDGET_MS)
  const before = (await readHost()).renderCount
  for (let i = 0; i < REDRAW_SCROLL_STEPS; i++) {
    await page.evaluate(async (dy) => {
      window.scrollBy(0, dy)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }, REDRAW_SCROLL_STEP_PX)
  }
  await waitForCanvasSettle(page, readHost, `effects=${effects} after the scroll`, REDRAW_SETTLE_BUDGET_MS)
  const after = { renders: (await readHost()).renderCount, scrollY: await page.evaluate(() => window.scrollY) }
  await recording.close()
  assert.deepEqual(errors, [], `effects=${effects}: unexpected browser errors: ${errors.join('; ')}`)
  assert.equal(after.scrollY, REDRAW_SCROLL_STEPS * REDRAW_SCROLL_STEP_PX, `effects=${effects}: the page did not scroll`)
  return after.renders - before
}

// A recording that missed page frames is missing evidence, not a lag
// measurement: it is retried on a fresh page, and fails after the last attempt.
const RECORDING_ATTEMPTS = 3
async function runModeVerified(browser, baseUrl, mode) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await runMode(browser, baseUrl, mode)
    } catch (error) {
      if (!(error instanceof IncompleteScreencastError) || attempt === RECORDING_ATTEMPTS) throw error
      console.warn(`${mode}: recording ${attempt}/${RECORDING_ATTEMPTS} unverified: ${error.message}`)
    }
  }
}

const reported = []
async function checkRaisedCards(browser, baseUrl) {
  const { page, close } = await recorder.openPage(browser)
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e)}`))
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`) })
  await page.setViewport(VIEWPORT)
  try {
    const steps = await measureRaisedCards(page, `${baseUrl}/__scroll-probe__.html`, VIEWPORT.height)
    assert.deepEqual(errors, [], `raised cards: unexpected browser errors: ${errors.join('; ')}`)
    console.log(`gpu-scroll-sync: raised cards against the page, for each step of the scroll: ${JSON.stringify(steps)}`)
    assertCardsHold(steps)
    reported.push({ label: RAISED_CASE, failure: null })
    return steps
  } catch (error) {
    reported.push({ label: RAISED_CASE, failure: failureOf(error) })
    throw error
  } finally {
    await close()
  }
}

const server = await createServer({
  root: labRoot,
  logLevel: 'silent',
  server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
  plugins: [
    sourcePatchPlugin('gpu-scroll-sync', sourcePatches, () => ({ fault })),
    {
      name: 'scroll-probe-html',
      configureServer(vite) {
        vite.middlewares.use(PICTURE_PATH, recorder.answerPicture)
        vite.middlewares.use('/favicon.ico', (_req, res) => {
          res.statusCode = 204
          res.end()
        })
        for (const [url, fixture] of [['/__scroll-probe__.html', 'scrollFixture.tsx'], ['/__scroll-draws__.html', 'scrollDrawsFixture.tsx']]) {
          vite.middlewares.use(url, async (req, res, next) => {
            try {
              const rawHtml = `<!doctype html><html><body style="margin:0;background:#0b0d12"><div id="root"></div><script type="module" src="/@fs/${here}/${fixture}"></script></body></html>`
              const transformed = await vite.transformIndexHtml(req.originalUrl ?? url, rawHtml)
              res.setHeader('content-type', 'text/html')
              res.end(transformed)
            } catch (err) {
              next(err)
            }
          })
        }
      },
    },
  ],
})
await server.listen()
const address = server.httpServer?.address()
const baseUrl = `http://127.0.0.1:${address.port}`

// A browser that fails to launch must still close the server, or node keeps running.
const browser = await recorder
  .launch([...CAPTURE_CHROME_ARGS, '--ignore-gpu-blocklist'])
  .catch(async (error) => {
    await server.close()
    throw error
  })
console.log(`gpu-scroll-sync: recording in ${await browser.version()}`)

async function checkEveryLayout() {
  const windowed = await runModeVerified(browser, baseUrl, 'window')
  assert.ok(
    windowed.initialCanvasHeight <= 800 + 680 && windowed.endCanvasHeight <= 800 + 680,
    `window mode exceeded overscan cap: initial=${windowed.initialCanvasHeight}, end=${windowed.endCanvasHeight}`,
  )
  assert.ok(
    windowed.initialActiveSources >= 4 && windowed.initialActiveSources < 24,
    `window mode did not hibernate far-offscreen cards: initialActiveSources=${windowed.initialActiveSources}`,
  )
  assert.equal(windowed.barePopInFrames, 0, `window mode popped in bare DOM: barePopInFrames=${windowed.barePopInFrames}`)
  assert.equal(
    windowed.reversalTransitions,
    0,
    `window mode thrashed sources on reversal: reversalTransitions=${windowed.reversalTransitions}`,
  )
  assert.ok(
    windowed.endTransform.includes('translate3d('),
    `window mode did not re-anchor via translate3d: ${windowed.endTransform}`,
  )

  const nested = await runModeVerified(browser, baseUrl, 'nested')
  assert.ok(
    nested.initialActiveSources >= 4 && nested.initialActiveSources < 24,
    `nested mode did not hibernate far-offscreen cards: initialActiveSources=${nested.initialActiveSources}`,
  )
  assert.equal(nested.barePopInFrames, 0, `nested mode popped in bare DOM: barePopInFrames=${nested.barePopInFrames}`)
  assert.equal(
    nested.reversalTransitions,
    0,
    `nested mode thrashed sources on reversal: reversalTransitions=${nested.reversalTransitions}`,
  )

  const fixed = await runModeVerified(browser, baseUrl, 'fixed')
  assert.ok(
    fixed.maxLagPx >= MIN_FAULT_LAG_PX && fixed.maxLagPx > windowed.maxLagPx + 4,
    `deliberate fault check failed: fixed lag ${fixed.maxLagPx}px vs window ${windowed.maxLagPx}px`,
  )

  const elementWindowed = await runModeVerified(browser, baseUrl, 'element-window')
  const elementNested = await runModeVerified(browser, baseUrl, 'element-nested')
  for (const [name, run] of [['element-window', elementWindowed], ['element-nested', elementNested]]) {
    assert.ok(
      run.initialActiveSources >= 4 && run.initialActiveSources < 24,
      `${name} mode did not hibernate far-offscreen copies: initialActiveSources=${run.initialActiveSources}`,
    )
    assert.equal(run.barePopInFrames, 0, `${name} mode showed a card on the page in view: barePopInFrames=${run.barePopInFrames}`)
    assert.equal(run.reversalTransitions, 0, `${name} mode thrashed sources on reversal: reversalTransitions=${run.reversalTransitions}`)
  }
  const elementFixed = await runModeVerified(browser, baseUrl, 'element-fixed')
  assert.ok(
    elementFixed.maxLagPx >= MIN_FAULT_LAG_PX && elementFixed.maxLagPx > elementWindowed.maxLagPx + 4,
    `element deliberate fault check failed: fixed lag ${elementFixed.maxLagPx}px vs element-window ${elementWindowed.maxLagPx}px`,
  )

  const scrollRedraws = {
    plain: await countScrollRedraws(browser, baseUrl, 'plain'),
    quiet: await countScrollRedraws(browser, baseUrl, 'quiet'),
    onframe: await countScrollRedraws(browser, baseUrl, 'onframe'),
    keylit: await countScrollRedraws(browser, baseUrl, 'keylit'),
  }
  console.log(`gpu-scroll-sync: frames drawn by a ${REDRAW_SCROLL_STEPS * REDRAW_SCROLL_STEP_PX} px scroll: ${JSON.stringify(scrollRedraws)}`)
  assert.ok(scrollRedraws.plain <= PLAIN_SCROLL_FRAMES, `a scroll of plain Surfaces drew ${scrollRedraws.plain} frames, over ${PLAIN_SCROLL_FRAMES}`)
  assert.equal(scrollRedraws.quiet, scrollRedraws.plain, `a scroll redrew a canvas whose material reads nothing of its place: ${scrollRedraws.quiet} frames against ${scrollRedraws.plain} for plain Surfaces`)
  assert.ok(scrollRedraws.onframe >= REDRAW_SCROLL_STEPS, `a scroll did not redraw on each step for a Surface with an onFrame: ${scrollRedraws.onframe} frames`)
  assert.ok(scrollRedraws.keylit >= REDRAW_SCROLL_STEPS, `a scroll did not redraw on each step for a material that reads the key light position: ${scrollRedraws.keylit} frames`)
  await checkScrollDraws(browser, baseUrl)

  return { windowed, nested, fixed, elementWindowed, elementNested, elementFixed, scrollRedraws }
}

try {
  const layouts = fault ? {} : await checkEveryLayout()
  const raised = await checkRaisedCards(browser, baseUrl)
  console.log(JSON.stringify({ gate: 'gpu-scroll-sync', recorder: recorder.name, ...layouts, raised }, null, 2))
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
  await server.close()
}
writeFaultReport(fault, reported)
