// gpu-hit-frame probe — whether a /gpu press during motion hits the mesh of
// the frame on screen.
//
// The law under test (decisions.md #33): a draw moves a Surface's mesh before
// the browser shows that draw. Until the next animation frame, a press hits
// the mesh of the frame before it; after that, the latest mesh.
//
// The fault: the gate raycast the mesh of the latest `onFrame`. On m2 on
// 2026-12-12 (Metal, headless Chrome, DPR 2, html-in-canvas), 479 of 480
// presses and releases hit the latest lens's row. With the lens moving 1 px or
// more in the latest frame, that row differed from the row one frame earlier
// in 9 of 63 presses.
//
// Method: gpu-studio's fisheye tab, its lens pinned with setFisheyeFocus and
// sent between rows 4 and 23 each trial, pressed and released with a real
// mouse at a random point while the focus spring moves. Each capture engine
// runs at DPR 1 and 2. A wrapper on GPUQueue.prototype.submit records the lens
// each frame drew, and an animation frame callback marks when that frame's
// turn on screen came. At the trusted pointerdown and pointerup, before the
// gate's own listeners, the page records the row under the pointer for the
// latest lens and for the lens one frame behind. The relayed event's target
// names the row the raycast hit.
//
// Most presses land where both lenses show one row, and those cannot tell the
// two meshes apart. The verdict comes from the telling presses: made before
// the latest frame's turn on screen, at a point where the two rows differ.
//
// What it leaves out: the page cannot see when the compositor shows a frame,
// so "on screen" follows the animation frame clock. Headless Chrome has no
// display, and its frames run on its own begin-frame clock.
//
// Ownership: this file drives and records. gpu-studio's handle owns the lens
// state and the row a lens draws at a client y (fisheyeRowAt). The rule is
// previousMesh.ts, read by gpuSurfaceHit.ts.
//
// Run: npm run probe:gpu-hit-frame. TRIALS (default 80) per condition;
// THROTTLES (default "1") are CPU throttle rates; HIT_FRAME_OUT writes every
// trial as JSON, and HIT_FRAME_IN judges such a file without a browser.
//
// Limits: the Done button and hover are unchecked.

import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createServer } from 'vite'
import { assertEngine } from '../captureEngineNames.ts'
import { openGatePage } from '../gpuGatePage.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { waitForStudio, waitForStudioIdle } from '../gpu-runtime/helpers.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const TRIALS = Number(process.env.TRIALS ?? 80)
const THROTTLES = (process.env.THROTTLES ?? '1').split(',').map(Number)
// The trials alternate the lens between these rows: 19 rows, 418 px of focus
// travel, so the spring passes most rows of the panel at speed.
const LENS_ROWS = [23, 4]
// The spring covers most of the travel between the two rows in this many frames.
const MOTION_FRAMES = 15
// The old raycast hit the latest row on every telling press, so a few separate the two rules.
const MIN_TELLING = 8
// The page's row and the raycast's row can disagree at a row's edge: 1 of 480 on 2026-12-12.
const MIN_AGREEMENT = 0.95
// Such an edge press counts for more among the few telling ones: 1 of 21 at DPR 1 on 2026-12-23.
const MIN_TELLING_AGREEMENT = 0.8

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const between = (lo, hi) => lo + Math.random() * (hi - lo)

/** Wilson score interval, 95 %, for k of n. */
function wilson(k, n) {
  if (n === 0) return [0, 1]
  const z = 1.96
  const p = k / n
  const centre = (p + (z * z) / (2 * n)) / (1 + (z * z) / n)
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n)
  return [Math.max(0, centre - half), Math.min(1, centre + half)]
}

const share = (k, n) => {
  const [lo, hi] = wilson(k, n)
  return `${k}/${n} (${((100 * k) / Math.max(1, n)).toFixed(1)} %, 95 % interval ${(100 * lo).toFixed(1)} to ${(100 * hi).toFixed(1)} %)`
}

// Runs in the page, once the canvas is idle.
function installRecorder() {
  const studio = window.__gpuStudio
  if (!studio) throw new Error('gpu-hit-frame: window.__gpuStudio is missing')
  const frames = new Map()
  const submit = GPUQueue.prototype.submit
  GPUQueue.prototype.submit = function (buffers) {
    const result = submit.call(this, buffers)
    const before = studio.stats().renderCount
    // A frame's submissions run before its render count rises in the same
    // task; one made outside a frame leaves the count where it was. The lens
    // is read once the task ends, because a texture's mipmap submission runs
    // before the Surface's onFrame moves the lens.
    queueMicrotask(() => {
      const after = studio.stats().renderCount
      if (after <= before || frames.has(after)) return
      const { focusDomY, amp } = studio.fisheyeState()
      const frame = { lens: { focusDomY, amp }, shown: false }
      frames.set(after, frame)
      frames.delete(after - 16)
      requestAnimationFrame(() => { frame.shown = true })
    })
    return result
  }

  const rowOf = (target) => {
    const row = target instanceof Element ? target.closest('[data-testid^="fisheye-row-"]') : null
    return row ? Number(row.dataset.testid.slice('fisheye-row-'.length)) : null
  }
  const rowUnder = (y, frame) => (frame ? studio.fisheyeRowAt(y, frame.lens) : undefined)
  let trial = { down: null, up: null }
  let pending = null
  const onPointer = (kind) => (e) => {
    if (e.isTrusted) {
      const count = studio.stats().renderCount
      const latest = frames.get(count)
      const behind = frames.get(count - 1)
      trial[kind] = {
        y: e.clientY,
        latestShown: latest?.shown ?? null,
        latestLens: latest?.lens ?? null,
        behindLens: behind?.lens ?? null,
        rowLatest: rowUnder(e.clientY, latest),
        rowBehind: rowUnder(e.clientY, behind),
        relayed: false,
        raycastRow: null,
      }
      pending = kind
    } else if (pending === kind) {
      trial[kind].relayed = true
      trial[kind].raycastRow = rowOf(e.target)
      pending = null
    }
  }
  window.addEventListener('pointerdown', onPointer('down'), true)
  window.addEventListener('pointerup', onPointer('up'), true)
  window.__hitFrame = {
    take() {
      const done = trial
      trial = { down: null, up: null }
      pending = null
      return done
    },
  }
}

async function adapterInfo(page) {
  return page.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter()
    const info = adapter?.info
    return info ? `${info.vendor} ${info.architecture} ${info.description}`.trim() : 'no adapter'
  })
}

async function runCondition(browser, baseUrl, { engine, dpr, throttle }) {
  const snapdom = engine === 'snapdom'
  const { page, errors } = await openGatePage(browser, `${baseUrl}/?scene=gpu-studio&bare=1&tab=fisheye${snapdom ? '&capture=snapdom' : ''}`, {
    width: 1200,
    height: 900,
    deviceScaleFactor: dpr,
    nativeCapture: !snapdom,
  })
  try {
    await page.waitForFunction(() => Boolean(window.__gpuStudio && window.__munari), { timeout: 10_000 })
    await assertEngine(page, snapdom)
    await waitForStudio(page, 'Fisheye in the scene', () => window.__gpuStudio?.presentation() === 'scene')
    await waitForStudio(page, 'Flat fisheye lens at rest', () => window.__gpuStudio?.fisheyeState()?.resting === true)
    await waitForStudioIdle(page)
    const adapter = await adapterInfo(page)
    // The lens is flat here, so these points are the rows' unwarped places.
    const flat = await page.evaluate(() => ({
      x: window.__gpuStudio.fisheyePoint(12, 'row').x,
      top: window.__gpuStudio.fisheyePoint(1, 'row').y,
      bottom: window.__gpuStudio.fisheyePoint(26, 'row').y,
    }))
    await page.evaluate(installRecorder)
    const cdp = await page.createCDPSession()
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle })
    const trials = []
    for (let i = 0; i < TRIALS; i++) {
      const start = await page.evaluate((row) => {
        window.__gpuStudio.setFisheyeFocus(row)
        return window.__gpuStudio.stats().renderCount
      }, LENS_ROWS[i % 2])
      const frames = Math.ceil(between(0, MOTION_FRAMES))
      await page.waitForFunction((n) => window.__gpuStudio.stats().renderCount >= n, { polling: 'raf' }, start + frames)
      await page.mouse.move(flat.x, between(flat.top, flat.bottom))
      // A move is dispatched with the frame; a random wait after it spreads
      // the press across the frame interval.
      await sleep(between(0, 34))
      await page.mouse.down()
      await sleep(between(30, 90))
      await page.mouse.up()
      trials.push(await page.evaluate(() => window.__hitFrame.take()))
    }
    return { engine, dpr, throttle, adapter, trials, errors: [...errors] }
  } finally {
    await page.close()
  }
}

const moved = (e) =>
  Boolean(e?.latestLens && e.behindLens) &&
  (e.latestLens.focusDomY !== e.behindLens.focusDomY || e.latestLens.amp !== e.behindLens.amp)
const rowOnScreen = (e) => (e.latestShown ? e.rowLatest : e.rowBehind)

function judge({ engine, dpr, throttle, adapter, trials, errors }) {
  const name = `${engine} @${dpr}x, CPU throttle ${throttle}x`
  const events = trials.flatMap((t) => [t.down, t.up]).filter((e) => moved(e) && e.relayed)
  const agree = events.filter((e) => e.raycastRow === rowOnScreen(e)).length
  const telling = events.filter((e) => !e.latestShown && e.rowBehind !== e.rowLatest)
  const onScreen = telling.filter((e) => e.raycastRow === e.rowBehind).length
  const latest = telling.filter((e) => e.raycastRow === e.rowLatest).length
  const lines = [
    `${name}, adapter ${adapter}: ${events.length} presses and releases with the lens moving`,
    `  hit the row on screen: ${share(agree, events.length)}`,
    `  telling, where the latest frame shows another row: ${telling.length}; hit the row on screen: ${share(onScreen, telling.length)}; hit the latest frame's row: ${latest}`,
  ]
  const problems = errors.map((e) => `${name}: page error: ${e}`)
  if (telling.length < MIN_TELLING) problems.push(`${name}: only ${telling.length} telling presses, fewer than ${MIN_TELLING}; raise TRIALS`)
  if (agree < events.length * MIN_AGREEMENT) problems.push(`${name}: ${events.length - agree} of ${events.length} hit a row that is not on screen`)
  if (onScreen < telling.length * MIN_TELLING_AGREEMENT) problems.push(`${name}: ${telling.length - onScreen} of ${telling.length} telling presses missed the row on screen, ${latest} of them for the latest frame's row`)
  return { lines, problems }
}

async function measure() {
  const chromePath = findChrome()
  if (!chromePath) throw new Error('gpu-hit-frame: Chrome executable is required (set CHROME_PATH)')
  let browser
  let server
  try {
    browser = await launchChrome({
      executablePath: chromePath,
      headless: true,
      args: [
        ...WEBGPU_CHROME_ARGS,
        '--enable-features=CanvasDrawElement',
        '--ignore-gpu-blocklist',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
      ],
    })
    server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
    await server.listen()
    const port = server.config.server.port ?? server.httpServer.address().port
    const runs = []
    for (const throttle of THROTTLES) {
      for (const engine of ['html-in-canvas', 'snapdom']) {
        for (const dpr of [1, 2]) runs.push(await runCondition(browser, `http://localhost:${port}`, { engine, dpr, throttle }))
      }
    }
    if (process.env.HIT_FRAME_OUT) writeFileSync(process.env.HIT_FRAME_OUT, JSON.stringify(runs, null, 1))
    return runs
  } finally {
    await browser?.close()
    await server?.close()
  }
}

const runs = process.env.HIT_FRAME_IN ? JSON.parse(readFileSync(process.env.HIT_FRAME_IN, 'utf8')) : await measure()
const problems = []
for (const run of runs) {
  const verdict = judge(run)
  console.log(verdict.lines.join('\n'))
  problems.push(...verdict.problems)
}
if (problems.length) {
  console.error('\ngpu-hit-frame: failed:')
  for (const p of problems) console.error(`  ${p}`)
  process.exitCode = 1
}
