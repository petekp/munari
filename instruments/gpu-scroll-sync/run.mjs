// Chrome CDP scroll-sync gate — verifies compositor-locked WebGPU canvas
// windowing (`?mode=window`) stays within 3px of DOM across fast wheel scroll
// and re-anchoring, while fixed-canvas mode (`?mode=fixed`) fails the check.
// `?mode=nested` puts the same grid in an `overflow: auto` scroller, where
// residency must still wake Surfaces before they enter view (decisions.md #86).
// The recording ends at a page frame and must show every page frame of the
// scroll, so a recorder that skipped the worst frame cannot pass the lag check.

import assert from 'node:assert/strict'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { IncompleteScreencastError, requirePageFrameSpan } from '../screencastCoverage.ts'
import { createScreencastRecorder, scoreScreencast } from '../screencastRecording.ts'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome } from '../findChrome.mjs'
import { launchBeginFrameBrowser, runModeBeginFrame } from './beginFrameDiag.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')

const chromePath = findChrome()

assert.ok(chromePath, 'Chrome executable is required (set CHROME_PATH)')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const strict = process.env.STRICT_CAPABILITY === '1'
const MAX_WINDOW_LAG_PX = 3
const MIN_FAULT_LAG_PX = 6

function createStripeLagScorer() {
  const findStripes = (image, xCss, wCss) => {
    const sx = image.width / window.innerWidth
    const sy = image.height / window.innerHeight
    const x0 = Math.round(xCss * sx)
    const w = Math.max(4, Math.round(wCss * sx))
    const data = image.ctx.getImageData(x0, 0, w, image.height).data
    const activeRows = []
    for (let y = Math.round(24 * sy); y < image.height - Math.round(24 * sy); y++) {
      let hits = 0
      const base = y * w * 4
      for (let x = 0; x < w; x++) {
        const i = base + x * 4
        if (data[i] > 180 && data[i] - data[i + 1] > 100) hits++
      }
      if (hits >= w * 0.7) activeRows.push(y / sy)
    }
    const centers = []
    let start = -1
    let sum = 0
    let count = 0
    for (let i = 0; i < activeRows.length; i++) {
      const y = activeRows[i]
      if (start < 0) {
        start = y
        sum = y
        count = 1
      } else if (y - activeRows[i - 1] <= 3) {
        sum += y
        count++
      } else {
        if (count >= 10) centers.push(sum / count)
        start = y
        sum = y
        count = 1
      }
    }
    if (count >= 10) centers.push(sum / count)
    return centers
  }

  const rows = []
  return {
    inspect(image, frame) {
      const domYs = findStripes(image, 100, 60)
      const gpuYs = findStripes(image, 320, 100)
      let maxDiff = 0
      let matched = 0
      for (const dy of domYs) {
        let best = Infinity
        for (const gy of gpuYs) {
          const d = Math.abs(gy - dy)
          if (d < best) best = d
        }
        if (best <= 80) {
          matched++
          if (best > maxDiff) maxDiff = best
        }
      }
      const row = { index: frame.index, matched, gpuCount: gpuYs.length, maxDiff }
      rows.push(row)
      return row
    },
    summarize() {
      return rows
    },
  }
}

async function runMode(browser, baseUrl, mode) {
  const page = await browser.newPage()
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
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 })
  await page.goto(`${baseUrl}/__scroll-probe__.html?mode=${mode}`, { waitUntil: 'load' })
  await page.waitForFunction(
    () => document.querySelectorAll('canvas').length >= 1,
    { timeout: 10_000 },
  )
  const hasNative = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
  if (strict) assert.equal(hasNative, true, 'STRICT_CAPABILITY=1 requires HTML-in-canvas support')

  // Wait until the first GPU frame finishes drawing and hides page slots cleanly.
  await page.waitForFunction(
    () => {
      const slots = document.querySelectorAll('[data-gpu-page-slot]')
      return (
        slots.length === 24 &&
        getComputedStyle(slots[0]).visibility === 'hidden'
      )
    },
    { timeout: 10_000 },
  )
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
      cssH: c.style.height,
      transform: c.style.transform,
      activeSources: stats.activeSources,
    }
  })

  const rec = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1, maxWidth: 1280, maxHeight: 800 })
  await rec.start()
  const pageFrameNow = () => page.evaluate(() => window.__screencastClock.current())
  await page.waitForFunction(() => window.__screencastClock.current() !== null)
  const scrollStartFrame = await pageFrameNow()
  for (let i = 0; i < 22; i++) {
    await page.mouse.wheel({ deltaY: 110 })
    await sleep(16)
  }
  // The judged span is named by page frames, which no image timestamp can
  // shift: it must show every page frame from the first wheel to the one read
  // here, after the last wheel. The stop is by time with END_SLACK_MS of slack:
  // a stop by page frame decodes images inside this page, and an image that
  // precedes the end frame's image fails the span check instead of shortening
  // the judged scroll. After the last wheel the page re-anchors its canvas and
  // the screencast skipped 15 page frames on m2 (2026-12-01), which the span
  // does not claim.
  const { frame: scrollEndFrame, at: scrollEndAt } = await page.evaluate(() => ({
    frame: window.__screencastClock.current(),
    at: performance.timeOrigin + performance.now(),
  }))
  await sleep(120)
  const capture = await rec.stop({ through: scrollEndAt + END_SLACK_MS, timeoutMs: 3000 })
  const scored = await scoreScreencast(page, capture, {
    context: {},
    createScorer: createStripeLagScorer,
  })
  await rec.dispose()
  try {
    requirePageFrameSpan(scored.rows.map((row) => row.pageFrame), scrollStartFrame, scrollEndFrame)
  } catch (error) {
    await page.close()
    throw error
  }

  const endState = await page.evaluate(() => {
    const c = [...document.querySelectorAll('canvas')].find((el) => el.style.zIndex === '10')
    const r = c.getBoundingClientRect()
    window.__scrollProbeWatch.running = false
    const stats = window.__scrollProbeStats()
    const scroller = document.querySelector('[data-scroll-root]')
    return {
      scrollY: scroller ? scroller.scrollTop : window.scrollY,
      canvasHeight: r.height,
      transform: c.style.transform,
      barePopInFrames: window.__scrollProbeWatch.barePopInFrames,
      labelsBeforeReversal: stats.labels,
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

  const validRows = scored.rows.filter((r) => r.value && r.value.matched >= 2).map((r) => r.value)
  assert.ok(validRows.length >= 6, `${mode}: expected >= 6 scored mid-scroll frames, got ${validRows.length}`)
  const maxLagPx = Math.max(...validRows.map((r) => r.maxDiff))
  const minMatched = Math.min(...validRows.map((r) => r.matched))
  await page.close()
  return {
    mode,
    frames: validRows.length,
    minMatched,
    maxLagPx: Number(maxLagPx.toFixed(2)),
    scrollY: endState.scrollY,
    initialActiveSources: initialState.activeSources,
    barePopInFrames: endState.barePopInFrames,
    reversalTransitions,
    initialCanvasHeight: initialState.height,
    endCanvasHeight: endState.canvasHeight,
    endTransform: endState.transform,
  }
}

// A recording that missed page frames is missing evidence, not a lag
// measurement: it is retried on a fresh page, and fails after the last attempt.
const RECORDING_ATTEMPTS = 3
// Measured image timestamps ran 80+ ms ahead of their page frames (2026-12-01).
const END_SLACK_MS = 400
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

const server = await createServer({
  root: labRoot,
  logLevel: 'silent',
  server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
  plugins: [
    {
      name: 'scroll-probe-html',
      configureServer(vite) {
        vite.middlewares.use('/favicon.ico', (_req, res) => {
          res.statusCode = 204
          res.end()
        })
        vite.middlewares.use('/__scroll-probe__.html', async (req, res, next) => {
          try {
            const rawHtml = `<!doctype html><html><body style="margin:0;background:#0b0d12"><div id="root"></div><script type="module" src="/@fs/${here}/scrollFixture.tsx"></script></body></html>`
            const transformed = await vite.transformIndexHtml(req.originalUrl ?? '/__scroll-probe__.html', rawHtml)
            res.setHeader('content-type', 'text/html')
            res.end(transformed)
          } catch (err) {
            next(err)
          }
        })
      },
    },
  ],
})
await server.listen()
const address = server.httpServer?.address()
const baseUrl = `http://127.0.0.1:${address.port}`

const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  args: [
    ...WEBGPU_CHROME_ARGS,
    '--enable-features=CanvasDrawElement',
    '--ignore-gpu-blocklist',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    ...(process.env.CI ? ['--no-sandbox'] : []),
  ],
})

try {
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
  assert.ok(
    windowed.maxLagPx <= MAX_WINDOW_LAG_PX,
    `window mode lag ${windowed.maxLagPx}px exceeded ${MAX_WINDOW_LAG_PX}px`,
  )
  assert.ok(windowed.minMatched >= 3, `window mode lost cards mid-scroll: minMatched=${windowed.minMatched}`)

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
  assert.ok(nested.maxLagPx <= MAX_WINDOW_LAG_PX, `nested mode lag ${nested.maxLagPx}px exceeded ${MAX_WINDOW_LAG_PX}px`)

  const fixed = await runModeVerified(browser, baseUrl, 'fixed')
  assert.ok(
    fixed.maxLagPx >= MIN_FAULT_LAG_PX && fixed.maxLagPx > windowed.maxLagPx + 4,
    `deliberate fault check failed: fixed lag ${fixed.maxLagPx}px vs window ${windowed.maxLagPx}px`,
  )

  console.log(JSON.stringify({ gate: 'gpu-scroll-sync', windowed, nested, fixed }, null, 2))
} catch (error) {
  console.log('[diag] gate failed, continuing to the BeginFrame diagnostic:', error?.message)
  process.exitCode = 1
}
// TEMPORARY diagnostic: BeginFrame recordings in chrome-headless-shell against
// today's screencast recordings, interleaved in one job.
let bfBrowser = null
try {
  bfBrowser = await launchBeginFrameBrowser(chromePath)
  const tally = { bf: { ok: 0, skip: 0, fail: 0, ms: [] }, sc: { ok: 0, skip: 0, fail: 0, ms: [] } }
  const record = async (kind, i, mode, run) => {
    const t0 = Date.now()
    try {
      const r = await run()
      const ms = Date.now() - t0
      if (mode === 'nested') { tally[kind].ok++; tally[kind].ms.push(ms) }
      console.log(`[diag] ${kind} ${i} ${mode} ok lag=${r.maxLagPx} frames=${r.frames} minMatched=${r.minMatched} images=${r.images ?? '-'} missing=${r.missing ?? '-'} bare=${r.barePopInFrames} rev=${r.reversalTransitions} active=${r.initialActiveSources} ms=${ms} at=${new Date().toISOString()}`)
    } catch (error) {
      const skip = error instanceof IncompleteScreencastError
      if (mode === 'nested') tally[kind][skip ? 'skip' : 'fail']++
      console.log(`[diag] ${kind} ${i} ${mode} ${skip ? 'skip' : 'FAIL'}: ${String(error?.message ?? error).slice(0, 300)} ms=${Date.now() - t0} at=${new Date().toISOString()}`)
    }
  }
  for (const [i, mode] of ['window', 'fixed', 'window', 'fixed', 'window', 'fixed'].entries()) {
    await record('bf', i, mode, () => runModeBeginFrame(bfBrowser, baseUrl, mode, createStripeLagScorer))
  }
  for (let i = 0; i < Number(process.env.DIAG_N ?? 100); i++) {
    await record('bf', i, 'nested', () => runModeBeginFrame(bfBrowser, baseUrl, 'nested', createStripeLagScorer))
    if (i % 5 === 0) await record('sc', i, 'nested', () => runMode(browser, baseUrl, 'nested'))
  }
  const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
  console.log('[diag] tally', JSON.stringify({
    bf: { ...tally.bf, ms: undefined, medianMs: median(tally.bf.ms) },
    sc: { ...tally.sc, ms: undefined, medianMs: median(tally.sc.ms) },
  }))
} finally {
  await bfBrowser?.close()
  await browser.close()
  await server.close()
}
