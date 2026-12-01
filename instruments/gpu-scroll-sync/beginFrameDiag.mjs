// TEMPORARY diagnostic (diag branch only): gate:gpu-scroll-sync recorded with
// Chrome's BeginFrame control in chrome-headless-shell, one screenshot per
// BeginFrame, three BeginFrames per wheel step. Not for main.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { requirePageFrameSpan, installScreencastClock } from '../screencastCoverage.ts'
import { scoreScreencast } from '../screencastRecording.ts'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const FRAME_MS = 1000 / 60
const FRAMES_PER_WHEEL = 3

export async function launchBeginFrameBrowser(chromePath) {
  const version = execFileSync(chromePath, ['--version'], { encoding: 'utf8' }).match(/\d+\.\d+\.\d+\.\d+/u)?.[0]
  const dir = path.join(os.tmpdir(), 'munari-headless-shell')
  const install = (spec) => execFileSync('npx', ['--yes', '@puppeteer/browsers', 'install', spec, '--path', dir], { encoding: 'utf8' })
  let installed
  try {
    installed = install(`chrome-headless-shell@${version}`)
  } catch (error) {
    console.log(`[diag] no headless shell for ${version}: ${String(error).slice(0, 200)}; using stable`)
    installed = install('chrome-headless-shell@stable')
  }
  const executablePath = installed.trim().split('\n').at(-1).split(' ').slice(1).join(' ')
  const browser = await puppeteer.launch({
    executablePath,
    headless: 'shell',
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
      '--enable-begin-frame-control',
      '--run-all-compositor-stages-before-draw',
      ...(process.env.CI ? ['--no-sandbox'] : []),
    ],
  })
  console.log(`[diag] chrome ${version}; headless shell ${await browser.version()} at ${executablePath}`)
  return browser
}

// Each call issues one BeginFrame. A frame with a screenshot request returns the
// composited image of that frame.
function createFramePump(client) {
  let pumping = null
  let stopRequested = false
  const frame = async (screenshot) => {
    const request = { interval: FRAME_MS }
    if (screenshot) request.screenshot = { format: 'png', optimizeForSpeed: true }
    return client.send('HeadlessExperimental.beginFrame', request)
  }
  return {
    frame,
    start() {
      if (pumping) return
      stopRequested = false
      pumping = (async () => {
        while (!stopRequested) {
          await frame(false)
          await sleep(FRAME_MS)
        }
      })()
    },
    async stop() {
      stopRequested = true
      const p = pumping
      pumping = null
      await p
    },
  }
}

async function openPage(browser) {
  const browserSession = await browser.target().createCDPSession()
  const { targetId } = await browserSession.send('Target.createTarget', { url: 'about:blank', enableBeginFrameControl: true })
  const target = await browser.waitForTarget((t) => t._targetId === targetId)
  const page = await target.page()
  const client = await page.createCDPSession()
  return { page, client, browserSession }
}

async function waitFor(page, fn, timeout = 20_000) {
  await page.waitForFunction(fn, { polling: 50, timeout })
}

export async function runModeBeginFrame(browser, baseUrl, mode, createStripeLagScorer) {
  const t0 = Date.now()
  const { page, client } = await openPage(browser)
  const pump = createFramePump(client)
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e)}`))
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`) })
  pump.start()
  try {
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 })
    await page.goto(`${baseUrl}/__scroll-probe__.html?mode=${mode}`, { waitUntil: 'load' })
    await waitFor(page, () => document.querySelectorAll('canvas').length >= 1)
    assert.equal(await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype), true, 'HTML-in-canvas missing')
    await waitFor(page, () => {
      const slots = document.querySelectorAll('[data-gpu-page-slot]')
      return slots.length === 24 && getComputedStyle(slots[0]).visibility === 'hidden'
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
      return { height: r.height, activeSources: stats.activeSources }
    })
    const clock = await page.evaluateHandle(installScreencastClock)
    await pump.stop()

    // ── recording: one BeginFrame per wheel step, each with its screenshot ──
    const shots = []
    let missing = 0
    const shoot = async () => {
      const r = await pump.frame(true)
      if (r.screenshotData) shots.push({ index: shots.length + missing, t: shots.length + missing + 1, data: r.screenshotData })
      else missing++
    }
    const pageFrameNow = () => page.evaluate(() => window.__screencastClock.current())
    await shoot()
    await shoot()
    const scrollStartFrame = await pageFrameNow()
    const framesPerWheel = FRAMES_PER_WHEEL
    for (let i = 0; i < 22; i++) {
      // A wheel is acknowledged only after a later BeginFrame, so it is
      // awaited after its frames.
      const wheel = page.mouse.wheel({ deltaY: 110 })
      for (let f = 0; f < framesPerWheel; f++) await shoot()
      await wheel
    }
    const scrollEndFrame = await pageFrameNow()
    for (let i = 0; i < 8; i++) await shoot()
    const recordMs = Date.now() - t0
    pump.start()
    const scored = await scoreScreencast(page, { encoding: 'png', frames: shots }, { context: {}, createScorer: createStripeLagScorer })
    requirePageFrameSpan(scored.rows.map((row) => row.pageFrame), scrollStartFrame, scrollEndFrame)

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
    await clock.evaluate((s) => s.dispose())
    await page.evaluate(() => {
      let prev = new Set(window.__scrollProbeStats().labels)
      const state = { running: true, transitions: 0 }
      window.__scrollProbeReversal = state
      const sample = () => {
        if (!state.running) return
        const curr = new Set(window.__scrollProbeStats().labels)
        for (const label of curr) if (!prev.has(label)) state.transitions++
        for (const label of prev) if (!curr.has(label)) state.transitions++
        prev = curr
        requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
    })
    for (let i = 0; i < 4; i++) { await page.mouse.wheel({ deltaY: -60 }); await sleep(20) }
    await sleep(80)
    for (let i = 0; i < 4; i++) { await page.mouse.wheel({ deltaY: 60 }); await sleep(20) }
    await sleep(120)
    const reversalTransitions = await page.evaluate(() => {
      const state = window.__scrollProbeReversal
      if (state) state.running = false
      return state?.transitions ?? 0
    })
    assert.deepEqual(errors, [], `${mode}: unexpected browser errors: ${errors.join('; ')}`)
    const validRows = scored.rows.filter((r) => r.value && r.value.matched >= 2).map((r) => r.value)
    const pageFrames = scored.rows.map((r) => r.pageFrame)
    return {
      mode,
      images: shots.length,
      missing,
      span: [scrollStartFrame, scrollEndFrame],
      pageFrames: `${pageFrames[0]}..${pageFrames.at(-1)}`,
      frames: validRows.length,
      minMatched: validRows.length ? Math.min(...validRows.map((r) => r.matched)) : null,
      maxLagPx: validRows.length ? Number(Math.max(...validRows.map((r) => r.maxDiff)).toFixed(2)) : null,
      lagPerImage: scored.rows.map((r) => (r.value ? Math.round(r.value.maxDiff) : null)).join(','),
      scrollY: endState.scrollY,
      initialActiveSources: initialState.activeSources,
      barePopInFrames: endState.barePopInFrames,
      reversalTransitions,
      initialCanvasHeight: initialState.height,
      endCanvasHeight: endState.canvasHeight,
      endTransform: endState.transform,
      recordMs,
      totalMs: Date.now() - t0,
    }
  } finally {
    await pump.stop()
    await page.close()
  }
}

