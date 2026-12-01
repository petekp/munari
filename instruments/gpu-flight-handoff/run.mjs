// CDP screencast gate for lab Flight — checks both native `html-in-canvas` and
// `snapdom` across liftoff, landing, retained input/focus, idle resource release,
// and crumple wad shadow contraction.

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { createScreencastRecorder, scoreScreencast } from '../screencastRecording.ts'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { MAX_SHADOW_SWAP_DELTA, verifyCrumpleShadow, verifyHandoffSequence, verifyLandingSwap } from './flightHandoffScore.ts'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')

const chromePath = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean).find(existsSync)

assert.ok(chromePath, 'Chrome executable is required (set CHROME_PATH)')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const strict = process.env.STRICT_CAPABILITY === '1'
// Page frames recorded after the first page-presented frame. Three give the
// post-swap check more than one frame of the settled card (decision #27).
const LANDING_PAGE_FRAMES_AFTER_SWAP = 3

function createFlightRectScorer(_ref, ctx) {
  const sampleBoxLuma = (image, rect) => {
    const sx = image.width / window.innerWidth
    const sy = image.height / window.innerHeight
    const x0 = Math.max(0, Math.floor(rect.x * sx))
    const y0 = Math.max(0, Math.floor(rect.y * sy))
    const w = Math.max(1, Math.floor(rect.w * sx))
    const h = Math.max(1, Math.floor(rect.h * sy))
    const data = image.ctx.getImageData(x0, y0, w, h).data
    let sum = 0
    for (let i = 0; i < data.length; i += 4) {
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
    }
    return sum / (w * h)
  }
  const rows = []
  return {
    inspect(image, frame) {
      const m = {
        index: frame.index,
        centerLuma: sampleBoxLuma(image, ctx.cardRect),
        shadowStripLuma: sampleBoxLuma(image, ctx.shadowRect),
      }
      rows.push(m)
      return m
    },
    summarize() {
      return rows
    },
  }
}

async function runMode(browser, baseUrl, mode, query) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e)}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource:')) {
      errors.push(`console: ${msg.text()}`)
    }
  })
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 })
  await page.goto(`${baseUrl}/?scene=flight&bare=1${query}`, { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForSelector('.l14-card')
  await sleep(250)

  const supportsNative = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
  if (mode === 'native' && strict) {
    assert.ok(supportsNative, 'STRICT_CAPABILITY=1 requires drawElementImage support')
  }

  // Verify idle cards allocate zero capture sources on mount.
  const idleBefore = await page.evaluate(() => window.__munari?.stats?.()?.length ?? -1)
  assert.equal(idleBefore, 0, `${mode}: idle Flight cards allocated ${idleBefore} sources before lift`)

  // Focus note input and type before lifting so we can verify focus/value survive the crossing.
  const noteSelector = '.l14-slot:first-child .l14-note'
  await page.click(noteSelector)
  await page.keyboard.type('hello')

  const geom = await page.evaluate(() => {
    const slot = document.querySelector('.l14-slot')
    const card = slot.querySelector('.l14-card')
    const foot = card.querySelector('.l14-foot')
    const del = card.querySelector('.l14-del')
    const cr = card.getBoundingClientRect()
    const fr = foot.getBoundingClientRect()
    const dr = del.getBoundingClientRect()
    // Sample white margin in the lower card body above foot border (no text glyphs).
    const cardRect = { x: cr.left + cr.width * 0.55, y: fr.top - 18, w: 60, h: 10 }
    // Sample horizontal shadow strip directly under the card's bottom border.
    const shadowRect = { x: cr.left + 20, y: cr.bottom + 1, w: cr.width - 40, h: 4 }
    const benchRect = { x: Math.max(8, cr.left - 44), y: cr.top, w: 24, h: 40 }
    return {
      cx: cr.left + cr.width * 0.5,
      cy: cr.top + 28,
      delX: dr.left + dr.width * 0.5,
      delY: dr.top + dr.height * 0.5,
      homeX: cr.left + cr.width * 0.5 - window.innerWidth * 0.5,
      homeY: window.innerHeight * 0.5 - (cr.top + cr.height * 0.5),
      cr: { left: cr.left, top: cr.top, width: cr.width, height: cr.height },
      cardRect,
      shadowRect,
      benchRect,
    }
  })

  // Measure resting baselines from live page screenshot.
  const sampleClipLuma = async (rect) => {
    const b64 = await page.screenshot({ encoding: 'base64', clip: { x: rect.x, y: rect.y, width: rect.w, height: rect.h } })
    return page.evaluate(async (img64) => {
      const img = new Image()
      img.src = `data:image/png;base64,${img64}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const d = ctx.getImageData(0, 0, c.width, c.height).data
      let sum = 0
      for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
      return sum / (c.width * c.height)
    }, b64)
  }

  const baseCardLuma = await sampleClipLuma(geom.cardRect)
  const baseShadowLuma = await sampleClipLuma(geom.shadowRect)
  const benchLuma = await sampleClipLuma(geom.benchRect)

  // Film lift edge (pointerdown at card -> swap into GL): no blank card frame and no shadow dropout on swap.
  // Also hover first so `.l14-del` starts visible, then verify `liveNode` stays on the page during `'lifting'`
  // (no `inert` placeholder) and `.l14-del` drops straight to opacity 0 on drag start with zero flicker.
  await page.mouse.move(geom.cx, geom.cy)
  await page.waitForFunction(
    () => {
      const del = document.querySelector('.l14-slot .l14-del')
      return Boolean(del) && parseFloat(getComputedStyle(del).opacity) >= 0.99
    },
    { timeout: 5_000 },
  )
  await page.evaluate(() => {
    const slot = document.querySelector('.l14-slot')
    const pageSlot = slot.querySelector('[data-gpu-page-slot]')
    const liveCard = slot.querySelector('.l14-card')
    window.__liftHoverStats = { sawPlaceholder: false, maxDelOpAfterDrag: 0, swapAt: 0, stop: false }
    const mo = new MutationObserver(() => {
      if (!window.__liftHoverStats.swapAt && pageSlot && pageSlot.style.visibility === 'hidden') {
        window.__liftHoverStats.swapAt = performance.timeOrigin + performance.now()
        mo.disconnect()
      }
    })
    if (pageSlot) mo.observe(pageSlot, { attributes: true, attributeFilter: ['style'] })
    function watch() {
      if (window.__liftHoverStats.stop) { mo.disconnect(); return }
      if (slot.querySelector('[inert] .l14-card')) window.__liftHoverStats.sawPlaceholder = true
      const del = liveCard.querySelector('.l14-del')
      if (liveCard.hasAttribute('data-dragging') && del) {
        const op = parseFloat(getComputedStyle(del).opacity)
        if (op > window.__liftHoverStats.maxDelOpAfterDrag) window.__liftHoverStats.maxDelOpAfterDrag = op
      }
      requestAnimationFrame(watch)
    }
    requestAnimationFrame(watch)
  })
  const recLift = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1 })
  await recLift.start()
  await page.mouse.down()
  await page.waitForFunction(
    () => Boolean(window.__liftHoverStats?.swapAt),
    { timeout: 10_000 },
  )
  const liftSwapAt = await page.evaluate(() => window.__liftHoverStats.swapAt)
  const liftCapture = await recLift.stop({ through: liftSwapAt + 16, timeoutMs: 2000 })
  assert.equal(liftCapture.collectionEnd.reached, true, `${mode}: lift screencast did not reach swap timestamp`)
  const liftHoverStats = await page.evaluate(() => {
    window.__liftHoverStats.stop = true
    return {
      sawPlaceholder: window.__liftHoverStats.sawPlaceholder,
      maxDelOpAfterDrag: window.__liftHoverStats.maxDelOpAfterDrag,
    }
  })
  assert.equal(liftHoverStats.sawPlaceholder, false, `${mode}: lifting unexpectedly evicted liveNode for an inert placeholder`)
  assert.equal(liftHoverStats.maxDelOpAfterDrag, 0, `${mode}: delete button bounced above opacity 0 during drag lift (${liftHoverStats.maxDelOpAfterDrag})`)
  const liftScore = await scoreScreencast(page, liftCapture, {
    context: { cardRect: geom.cardRect, shadowRect: geom.shadowRect },
    createScorer: createFlightRectScorer,
  })
  await recLift.dispose()
  const firstSwapRow = liftScore.rows.find((r) => r.t >= liftSwapAt)
  const swapCutoff = firstSwapRow ? firstSwapRow.t : liftSwapAt + 20
  const liftBoundarySummary = liftScore.rows.filter((r) => r.t <= swapCutoff && r.value).map((r) => r.value)
  assert.ok(liftBoundarySummary.length >= 2, `${mode}: expected >= 2 liftoff frames, got ${liftBoundarySummary.length}`)
  const liftVerdict = verifyHandoffSequence(liftBoundarySummary, baseCardLuma, baseShadowLuma, 0)
  assert.ok(liftVerdict.ok, `${mode} liftoff blank check failed: ${liftVerdict.reason}`)
  // Before the rising card tilts or covers shadowRect, check both brightening dropout and double-shadow spikes.
  const preTiltFrames = liftBoundarySummary.filter(
    (f) => f.shadowStripLuma < 220 && Math.abs(f.centerLuma - baseCardLuma) <= 2,
  )
  assert.ok(preTiltFrames.length >= 1, `${mode}: expected >= 1 pre-tilt liftoff frame`)
  const maxLiftShadowDelta = Math.max(0, ...preTiltFrames.map((f) => Math.abs(f.shadowStripLuma - baseShadowLuma)))
  assert.ok(
    maxLiftShadowDelta <= MAX_SHADOW_SWAP_DELTA,
    `${mode} liftoff shadow discontinuity: ${maxLiftShadowDelta.toFixed(1)} luma vs ${baseShadowLuma.toFixed(1)}`,
  )

  // Wait for climb, then film landing (pointerup -> home rest).
  await sleep(250)
  const recLand = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1 })
  await recLand.start()
  // Who painted the card in each page frame. A ResizeObserver callback runs after
  // every animation-frame callback of its frame, so it sees the clock number and
  // the slot visibility that frame paints, whatever order the callbacks ran in.
  await page.evaluate(() => {
    const pageSlot = document.querySelector('.l14-slot [data-gpu-page-slot]')
    const clock = window.__screencastClock
    if (!pageSlot || !clock) throw new Error('Landing presenter log needs the page slot and the screencast clock')
    const probe = document.createElement('div')
    probe.style.cssText = 'position:fixed;left:1px;top:0;width:1px;height:1px;pointer-events:none'
    document.body.append(probe)
    const presenters = []
    let raf = 0
    const ro = new ResizeObserver(() => {
      const frame = clock.current()
      if (frame !== null) presenters.push([frame, pageSlot.style.visibility === 'hidden' ? 'canvas' : 'page'])
    })
    ro.observe(probe)
    const grow = () => {
      probe.style.width = probe.style.width === '1px' ? '2px' : '1px'
      raf = requestAnimationFrame(grow)
    }
    raf = requestAnimationFrame(grow)
    window.__landPresenters = {
      firstPage: () => presenters.find(([, presenter]) => presenter === 'page')?.[0] ?? null,
      stop() {
        cancelAnimationFrame(raf)
        ro.disconnect()
        probe.remove()
        return presenters
      },
    }
  })
  await page.mouse.up()
  await page.waitForFunction(
    () => window.__landPresenters.firstPage() !== null && (window.__munari?.gpuStats?.('flight')?.workClaims ?? 1) === 0,
    { timeout: 10_000 },
  )
  // The recording runs until an image shows the third page frame after the page
  // first presents the card. Hosted image timestamps ran more than 80 ms ahead of
  // the frames they showed (2026-12-01), so a time bound ended before the swap.
  const firstPageFrame = await page.evaluate(() => window.__landPresenters.firstPage())
  const landCapture = await recLand.stop({ throughPageFrame: firstPageFrame + LANDING_PAGE_FRAMES_AFTER_SWAP, timeoutMs: 3000 })
  const landPresenters = new Map(await page.evaluate(() => window.__landPresenters.stop()))
  assert.equal(
    landCapture.collectionEnd.reached,
    true,
    `${mode}: no landing image showed page frame ${firstPageFrame + LANDING_PAGE_FRAMES_AFTER_SWAP} within 3000 ms (first page frame ${firstPageFrame})`,
  )
  const landScore = await scoreScreencast(page, landCapture, {
    context: { cardRect: geom.cardRect, shadowRect: geom.shadowRect },
    createScorer: createFlightRectScorer,
  })
  await recLand.dispose()
  const landFrames = landScore.rows.map((r) => ({ ...r.value, pageFrame: r.pageFrame }))
  const landVerdict = verifyLandingSwap(landFrames, landPresenters, baseCardLuma, baseShadowLuma)
  console.log(JSON.stringify({ gate: 'gpu-flight-handoff', mode, landing: landVerdict, baseShadowLuma: Number(baseShadowLuma.toFixed(2)) }))
  if (!landVerdict.ok) {
    const rows = landFrames.map((f) => ({
      index: f.index,
      pageFrame: f.pageFrame,
      presenter: f.pageFrame === null ? null : (landPresenters.get(f.pageFrame) ?? null),
      strip: Number(f.shadowStripLuma.toFixed(1)),
      card: Number(f.centerLuma.toFixed(1)),
    }))
    console.log(JSON.stringify({ gate: 'gpu-flight-handoff', mode, landingRows: rows }))
  }
  assert.ok(landVerdict.ok, `${mode} landing handoff check failed: ${landVerdict.reason}`)

  // Focus, input value, and lazy source teardown must survive liftoff + landing.
  const postLand = await page.evaluate((sel) => {
    const el = document.querySelector(sel)
    return {
      focused: document.activeElement === el,
      value: el?.value ?? '',
      activeSources: window.__munari?.stats?.()?.length ?? -1,
    }
  }, noteSelector)
  assert.equal(postLand.focused, true, `${mode}: note input lost focus across lift and landing`)
  assert.equal(postLand.value, 'hello', `${mode}: note input value lost`)
  assert.equal(postLand.activeSources, 0, `${mode}: active paint sources leaked after landing (${postLand.activeSources})`)

  // Pin exact z=0 GL swap parity directly (excluding post-swap Flight physics tilt).
  await page.mouse.move(geom.cx, geom.cy)
  await page.mouse.down()
  await page.waitForFunction(
    () => {
      const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
      return Boolean(slot) && getComputedStyle(slot).visibility === 'hidden'
    },
    { timeout: 10_000 },
  )
  const pinnedZ0 = await page.evaluate(({ homeX, homeY }) => {
    const f = window.__flight?.flight?.current
    if (!f) return false
    f.mode = 'float'
    f.anchor.set(homeX, homeY, 0)
    f.plate.p.set(homeX, homeY, 0)
    f.plate.v.set(0, 0, 0)
    f.plate.w.set(0, 0, 0)
    f.plate.q.set(0, 0, 0, 1)
    f.hold.set(0, 0, 0)
    f.handVel.set(0, 0, 0)
    f.prevTarget.set(homeX, homeY, 0)
    return true
  }, { homeX: geom.homeX, homeY: geom.homeY })
  assert.equal(pinnedZ0, true, `${mode}: window.__flight.flight.current missing during z=0 parity check`)
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await sleep(120)
  const glShadowZ0Luma = await sampleClipLuma(geom.shadowRect)
  const glCardZ0Luma = await sampleClipLuma(geom.cardRect)
  const z0ShadowDelta = Math.abs(glShadowZ0Luma - baseShadowLuma)
  assert.ok(
    z0ShadowDelta <= 4,
    `${mode} z=0 GL shadow parity mismatch: delta ${z0ShadowDelta.toFixed(1)} (${glShadowZ0Luma.toFixed(1)} vs ${baseShadowLuma.toFixed(1)})`,
  )
  assert.ok(
    baseCardLuma - glCardZ0Luma <= 4,
    `${mode} z=0 GL card luma mismatch: ${glCardZ0Luma.toFixed(1)} vs ${baseCardLuma.toFixed(1)}`,
  )
  await page.evaluate(() => {
    const f = window.__flight?.flight?.current
    if (f) f.mode = 'home'
  })
  await page.mouse.up()
  await page.waitForFunction(
    () => {
      const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
      return (
        Boolean(slot) &&
        getComputedStyle(slot).visibility === 'visible' &&
        (window.__munari?.gpuStats?.('flight')?.workClaims ?? 1) === 0
      )
    },
    { timeout: 10_000 },
  )

  // Test card crumple shadow contraction around the X corner & :active visual continuity across Page -> Capture.
  await page.mouse.move(geom.delX, geom.delY)
  await page.mouse.down()
  await page.waitForFunction(
    () => {
      const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
      return Boolean(slot) && getComputedStyle(slot).visibility === 'hidden'
    },
    { timeout: 10_000 },
  )
  const activeCarried = await page.evaluate(() =>
    Boolean(document.querySelector('.ui-root .l14-del')?.hasAttribute('data-active')),
  )
  assert.equal(activeCarried, true, `${mode}: delete button lost data-active visual state across page->capture lift`)
  await page.waitForFunction(() => (window.__flight?.flight?.current?.crumpleT ?? 0) >= 0.65, { timeout: 10_000 })
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const vacatedLeftLuma = await sampleClipLuma({
    x: geom.cr.left + 12,
    y: geom.cr.top + 36,
    w: 70,
    h: 90,
  })
  const wadUnderLuma = await sampleClipLuma({
    x: geom.delX - 55,
    y: geom.cr.top + geom.cr.height * 0.45,
    w: 70,
    h: 70,
  })
  await page.mouse.up()
  await sleep(400)

  const crumpleVerdict = verifyCrumpleShadow(vacatedLeftLuma, wadUnderLuma, benchLuma)
  assert.ok(crumpleVerdict.ok, `${mode} crumple shadow failed: ${crumpleVerdict.reason}`)
  assert.deepEqual(errors, [], `${mode} console/page errors: ${errors.join('; ')}`)
  await page.close()
  return {
    mode,
    liftFrames: liftScore.summary.length,
    landFrames: landScore.summary.length,
    z0ShadowDelta: Number(z0ShadowDelta.toFixed(2)),
    maxLiftShadowDelta: Number(maxLiftShadowDelta.toFixed(2)),
    landSwapStep: landVerdict.swapStep,
    maxLandPostSwapShadowDelta: landVerdict.maxPostSwapShadowDelta,
    maxLandBlankDrop: landVerdict.maxBlankDrop,
    crumpleVerdict,
    postLand,
  }
}

const server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
await server.listen()
const port = server.config.server.port ?? server.httpServer.address().port
const baseUrl = `http://localhost:${port}`
const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: 'new',
  args: [...WEBGPU_CHROME_ARGS, '--window-size=1280,900'],
})

try {
  const native = await runMode(browser, baseUrl, 'native', '')
  const snapdom = await runMode(browser, baseUrl, 'snapdom', '&capture=snapdom')
  console.log(JSON.stringify({ gate: 'gpu-flight-handoff', native, snapdom }, null, 2))
} finally {
  await browser.close()
  await server.close()
}
