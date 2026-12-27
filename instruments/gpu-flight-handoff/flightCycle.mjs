// Flight handoff cycle — one liftoff and landing of lab Flight's first card,
// recorded on a fresh page and judged by flightHandoffScore.ts.
//
// The law: a cycle whose recording the scorer refuses as missing evidence runs
// to its end, so every other check still holds it, then throws
// IncompleteScreencastError and run.mjs records it again (recordAttempts.ts).
// Any other failure, a page error included, throws a plain error and fails the
// gate at once. Each refusal is logged with its attempt, and the gate's summary
// counts them per mode.
//
// Faults, each run with STRICT_CAPABILITY=1:
//   FLIGHT_HANDOFF_FAULT=drop-frame         removes one page frame's images from the
//     liftoff of the first cycle and the landing of the second; the gate must
//     record a third cycle and pass, logging both refusals
//   FLIGHT_HANDOFF_FAULT=drop-frame-always  removes one from every liftoff; the gate
//     must fail with every attempt refused
//   FLIGHT_HANDOFF_FAULT=blank-landing      hides the card for the first page frame of
//     every landing and removes the images of the frame two after it; the gate
//     must fail on the first cycle, not record it again
//   FLIGHT_HANDOFF_FAULT=drag-unsampled     watches a drag attribute the card never
//     carries, so no sample sees the dragged card's delete button; the gate must
//     fail on the first cycle. Until 2026-12-15 the delete-button check passed
//     with no sample, since its maximum opacity starts at 0.
//
// Ownership: this module drives and records the cycle; run.mjs owns the
// attempts and the checks after it.

import assert from 'node:assert/strict'
import { assertEngine } from '../captureEngineNames.ts'
import { IncompleteScreencastError } from '../screencastCoverage.ts'
import { createScreencastRecorder, scoreScreencast } from '../screencastRecording.ts'
import { verifyLandingSwap, verifyLiftoffSwap } from './flightHandoffScore.ts'
import { installPresenterLog } from './presenterLog.ts'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const strict = process.env.STRICT_CAPABILITY === '1'
// Page frames recorded after the first page-presented frame. Three give the
// post-swap check more than one frame of the settled card (decision #27).
const LANDING_PAGE_FRAMES_AFTER_SWAP = 3
const fault = process.env.FLIGHT_HANDOFF_FAULT ?? ''
const FAULTS = ['', 'drop-frame', 'drop-frame-always', 'blank-landing', 'drag-unsampled']
assert.ok(FAULTS.includes(fault), `FLIGHT_HANDOFF_FAULT must be one of ${FAULTS.filter(Boolean).join(', ')}; got ${fault}`)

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

function reportSwap(mode, attempt, edge, verdict, frames, presenters, baseShadowLuma) {
  console.log(JSON.stringify({ gate: 'gpu-flight-handoff', mode, attempt, [edge]: verdict, baseShadowLuma: Number(baseShadowLuma.toFixed(2)) }))
  if (verdict.ok) return
  const rows = frames.map((f) => ({
    index: f.index,
    pageFrame: f.pageFrame,
    presenter: f.pageFrame === null ? null : (presenters.get(f.pageFrame) ?? null),
    strip: Number(f.shadowStripLuma.toFixed(1)),
    card: Number(f.centerLuma.toFixed(1)),
  }))
  console.log(JSON.stringify({ gate: 'gpu-flight-handoff', mode, attempt, [`${edge}Rows`]: rows }))
}

// Returns a refused verdict's reason, missing evidence the cycle's caller records
// again; a page that threw while recording fails at once, because a retry could hide it.
function requireSwap(mode, edge, verdict, errors) {
  assert.deepEqual(errors, [], `${mode} console/page errors: ${errors.join('; ')}`)
  if (verdict.refused) return `${mode} ${edge}: ${verdict.reason}`
  assert.ok(verdict.ok, `${mode} ${edge} handoff check failed: ${verdict.reason}`)
  return null
}

/** The rows without one page frame's images: the gate's drop-frame fault. */
const withoutPageFrame = (frames, dropped) => frames.filter((f) => f.pageFrame !== dropped)

/** Hides the card for the first frame the page presents it after a landing. */
function installBlankLanding() {
  const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
  const watch = () => {
    // The card returns to the slot at the landing, so it is found only then.
    const card = slot.querySelector('.l14-card')
    if (slot.style.visibility === 'hidden' || !card) return requestAnimationFrame(watch)
    card.style.visibility = 'hidden'
    requestAnimationFrame(() => { card.style.visibility = '' })
  }
  requestAnimationFrame(watch)
}

// One liftoff and landing on a fresh page. Returns the page, still open, for the
// checks that follow the cycle.
export async function recordCycle(browser, baseUrl, mode, query, attempt, deviceScaleFactor) {
  const page = await browser.newPage()
  try {
    return await recordCycleOn(page, baseUrl, mode, query, attempt, deviceScaleFactor)
  } catch (error) {
    await page.close()
    throw error
  }
}

async function recordCycleOn(page, baseUrl, mode, query, attempt, deviceScaleFactor) {
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e)}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource:')) {
      errors.push(`console: ${msg.text()}`)
    }
  })
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor })
  await page.goto(`${baseUrl}/?scene=flight&bare=1${query}`, { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForSelector('.l14-card')
  await sleep(250)

  assert.equal(await page.evaluate(() => window.devicePixelRatio), deviceScaleFactor)
  await assertEngine(page, mode === 'snapdom')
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
  await page.$eval(noteSelector, (input) => input.select())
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
    const b64 = await page.screenshot({ encoding: 'base64', clip: { x: rect.x, y: rect.y, width: rect.w, height: rect.h }, captureBeyondViewport: false })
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
  await page.evaluate((dragAttribute) => {
    const slot = document.querySelector('.l14-slot')
    const liveCard = slot.querySelector('.l14-card')
    window.__liftHoverStats = { sawPlaceholder: false, maxDelOpAfterDrag: 0, dragSamples: 0, stop: false }
    function watch() {
      if (window.__liftHoverStats.stop) return
      // The lifting copy in the capture root (`.ui-root`) is inert by design (decisions.md #63).
      if ([...slot.querySelectorAll('[inert] .l14-card')].some(card => !card.closest('.ui-root'))) window.__liftHoverStats.sawPlaceholder = true
      const del = liveCard.querySelector('.l14-del')
      const op = del?.isConnected ? parseFloat(getComputedStyle(del).opacity) : NaN
      if (liveCard.hasAttribute(dragAttribute) && Number.isFinite(op)) {
        window.__liftHoverStats.dragSamples += 1
        if (op > window.__liftHoverStats.maxDelOpAfterDrag) window.__liftHoverStats.maxDelOpAfterDrag = op
      }
      requestAnimationFrame(watch)
    }
    requestAnimationFrame(watch)
  }, fault === 'drag-unsampled' ? 'data-dragged' : 'data-dragging')
  const recLift = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1 })
  await recLift.start()
  await page.evaluate(installPresenterLog)
  await page.waitForFunction(() => window.__flightPresenters.first('page') !== null, { timeout: 10_000 })
  const pressFrame = await page.evaluate(() => window.__screencastClock.current())
  await page.mouse.down()
  await page.waitForFunction(() => window.__flightPresenters.first('canvas') !== null, { timeout: 10_000 })
  const firstCanvasFrame = await page.evaluate(() => window.__flightPresenters.first('canvas'))
  const liftCapture = await recLift.stop({ throughPageFrame: firstCanvasFrame, timeoutMs: 2000 })
  const liftPresenters = new Map(await page.evaluate(() => window.__flightPresenters.stop()))
  assert.equal(
    liftCapture.collectionEnd.reached,
    true,
    `${mode}: no liftoff image showed page frame ${firstCanvasFrame} within 2000 ms`,
  )
  const liftHoverStats = await page.evaluate(() => {
    window.__liftHoverStats.stop = true
    return {
      sawPlaceholder: window.__liftHoverStats.sawPlaceholder,
      maxDelOpAfterDrag: window.__liftHoverStats.maxDelOpAfterDrag,
      dragSamples: window.__liftHoverStats.dragSamples,
    }
  })
  assert.ok(liftHoverStats.dragSamples > 0, `${mode}: no page frame showed the dragged card with its delete button, so the delete button's opacity was never read`)
  assert.equal(liftHoverStats.sawPlaceholder, false, `${mode}: lifting unexpectedly evicted liveNode for an inert placeholder`)
  assert.equal(liftHoverStats.maxDelOpAfterDrag, 0, `${mode}: delete button bounced above opacity 0 during drag lift (${liftHoverStats.maxDelOpAfterDrag})`)
  const liftScore = await scoreScreencast(page, liftCapture, {
    context: { cardRect: geom.cardRect, shadowRect: geom.shadowRect },
    createScorer: createFlightRectScorer,
  })
  await recLift.dispose()
  const recordedLift = liftScore.rows.map((r) => ({ ...r.value, pageFrame: r.pageFrame }))
  const dropLift = fault === 'drop-frame-always' || (fault === 'drop-frame' && attempt === 1)
  const liftFrames = dropLift ? withoutPageFrame(recordedLift, Math.floor((pressFrame + firstCanvasFrame) / 2)) : recordedLift
  const liftVerdict = verifyLiftoffSwap(liftFrames, liftPresenters, pressFrame, baseCardLuma, baseShadowLuma)
  reportSwap(mode, attempt, 'liftoff', liftVerdict, liftFrames, liftPresenters, baseShadowLuma)
  const liftRefusal = requireSwap(mode, 'liftoff', liftVerdict, errors)

  // Wait for climb, then film landing (pointerup -> home rest).
  await sleep(250)
  const recLand = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1 })
  await recLand.start()
  await page.evaluate(installPresenterLog)
  if (fault === 'blank-landing') await page.evaluate(installBlankLanding)
  await page.mouse.up()
  await page.waitForFunction(
    () => window.__flightPresenters.first('page') !== null && (window.__munari?.gpuStats?.('flight')?.workClaims ?? 1) === 0,
    { timeout: 10_000 },
  )
  // The recording runs until an image shows the third page frame after the page
  // first presents the card. Hosted image timestamps ran more than 80 ms ahead of
  // the frames they showed (2026-12-01), so a time bound ended before the swap.
  const firstPageFrame = await page.evaluate(() => window.__flightPresenters.first('page'))
  const landEndFrame = firstPageFrame + LANDING_PAGE_FRAMES_AFTER_SWAP
  const landCapture = await recLand.stop({ throughPageFrame: landEndFrame, timeoutMs: 3000 })
  const landPresenters = new Map(await page.evaluate(() => window.__flightPresenters.stop()))
  assert.equal(
    landCapture.collectionEnd.reached,
    true,
    `${mode}: no landing image showed page frame ${landEndFrame} within 3000 ms (first page frame ${firstPageFrame})`,
  )
  const landScore = await scoreScreencast(page, landCapture, {
    context: { cardRect: geom.cardRect, shadowRect: geom.shadowRect },
    createScorer: createFlightRectScorer,
  })
  await recLand.dispose()
  const recordedLand = landScore.rows.map((r) => ({ ...r.value, pageFrame: r.pageFrame }))
  const dropLand = (fault === 'drop-frame' && attempt === 2) || fault === 'blank-landing'
  const landFrames = dropLand ? withoutPageFrame(recordedLand, firstPageFrame + (fault === 'blank-landing' ? 2 : 0)) : recordedLand
  const landVerdict = verifyLandingSwap(landFrames, landPresenters, landEndFrame, baseCardLuma, baseShadowLuma)
  reportSwap(mode, attempt, 'landing', landVerdict, landFrames, landPresenters, baseShadowLuma)
  const landRefusal = requireSwap(mode, 'landing', landVerdict, errors)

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
  const refusals = [liftRefusal, landRefusal].filter(Boolean)
  if (refusals.length) throw new IncompleteScreencastError(refusals.join('; '))
  return {
    page,
    errors,
    geom,
    baseCardLuma,
    baseShadowLuma,
    benchLuma,
    sampleClipLuma,
    liftFrames: liftScore.summary.length,
    landFrames: landScore.summary.length,
    liftVerdict,
    landVerdict,
    postLand,
  }
}
