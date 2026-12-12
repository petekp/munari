import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { createScreencastRecorder, scoreScreencast } from '../screencastRecording.ts'
import { createMobileScorer, maximumReverseExcursion, summarizeTouch } from './score.ts'
import { browserStartupTrace, collectStartupRequests, observeAdapter, observeScrollJumps, observeTiming } from './startupTrace.mjs'
import { defaultDist, serveMobileFixture } from './fixtureServer.mjs'
import { readMobileState, readVideoArrival } from './fixtureState.mjs'
import { summarizeSwipeMedia } from './mediaConcurrency.ts'

const mode = process.argv[2]
assert.ok(mode === '--android' || mode === '--emulated', 'Pass --android or --emulated')
const android = mode === '--android'
const heldAdapter = process.argv.includes('--hold-adapter')
const blurBeforeEnhanced = process.argv.includes('--blur-before-enhanced')
const traceStartup = process.env.MUNARI_MOBILE_TRACE === '1'
const pausedMediaControl = process.env.MUNARI_MOBILE_PAUSED_MEDIA === '1'
const dist = path.resolve(process.env.MUNARI_MOBILE_DIST ?? defaultDist)
const visibleMedia = process.argv.includes('--visible-media')
const nativeLazy = process.env.MUNARI_MOBILE_NATIVE_LAZY === '1'
assert.ok(!(visibleMedia && nativeLazy), 'Choose a single media-loading comparison')
const DEFAULT_KEEP_MARGIN_CSS_PX = 960
const MAX_REVERSE_CSS_PX = 1
const serial = process.env.MUNARI_ANDROID_SERIAL
const adb = (...args) => execFileSync('adb', [...(serial ? ['-s', serial] : []), ...args], { encoding: 'utf8' }).trim()
const cleanup = []
const deviceFacts = {}
let browser, server, page, recording

async function connect(port) {
  if (!android) {
    return launchChrome({
      executablePath: requireChrome(),
      headless: true,
      args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--autoplay-policy=no-user-gesture-required'],
    })
  }
  assert.equal(adb('get-state'), 'device', 'Connect and authorize one Android device')
  const qemu = ['ro.kernel.qemu', 'ro.boot.qemu'].some(property => adb('shell', 'getprop', property) === '1')
  assert.ok(!qemu, 'Use a physical Android handset for --android; this device reports an emulator')
  Object.assign(deviceFacts, {
    model: adb('shell', 'getprop', 'ro.product.model'),
    android: adb('shell', 'getprop', 'ro.build.version.release'),
  })
  const local = adb('forward', 'tcp:0', 'localabstract:chrome_devtools_remote')
  cleanup.push(() => adb('forward', '--remove', `tcp:${local}`))
  adb('reverse', '--no-rebind', `tcp:${port}`, `tcp:${port}`)
  cleanup.push(() => adb('reverse', '--remove', `tcp:${port}`))
  return puppeteer.connect({ browserURL: `http://127.0.0.1:${local}`, defaultViewport: null })
}

const browserState = page => page.evaluate(readMobileState)

async function tapCheckbox(client, page) {
  const point = await page.$eval('#first-tap', element => {
    const rect = element.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  })
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForFunction(() => window.touchProbe.firstInput, { timeout: 3_000 })
}

async function scroll(client, page, viewport) {
  const signs = [-1, -1, -1, 1, -1, 1, 1, 1]
  const travel = Math.round(Math.min(440, viewport.height * .62))
  const steps = []
  for (const direction of signs) {
    const before = await browserState(page)
    await client.send('Input.synthesizeScrollGesture', {
      x: Math.round(viewport.width - 30),
      y: Math.round(viewport.height * (direction < 0 ? .87 : .13)),
      yDistance: direction * travel,
      speed: 340,
      gestureSourceType: 'touch',
      preventFling: true,
    })
    steps.push({ direction, before, after: await browserState(page) })
  }
  return steps
}

function latestMedia(before, after) {
  return Object.keys(before.media).filter(row => after.media[row] > before.media[row]).map(Number)
}

async function startRecording(page) {
  recording = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1, maxWidth: 430, maxHeight: 900 })
  await recording.start()
  await page.waitForFunction(() => window.__screencastClock.current() !== null, { timeout: 2_000 })
}

async function recordTouch(client, page, viewport) {
  await page.evaluate(() => {
    const timing = window.touchTiming
    const probe = window.touchProbe
    const scroller = document.getElementById('scroller')
    timing.frames = []
    timing.droppedSamples = 0
    timing.active = true
    const tick = time => {
      if (!timing.active) return
      if (timing.frames.length < 1800) {
        const videos = Object.fromEntries([...probe.halfVisible].map(([row, visit]) => [row, [probe.media.get(row) ?? 0, visit]]))
        timing.frames.push({ time, at: performance.timeOrigin + performance.now(), scrollTop: scroller.scrollTop, videos })
      } else timing.droppedSamples++
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  const steps = await scroll(client, page, viewport)
  const mediaBefore = await browserState(page)
  await pause(350)
  const settled = await browserState(page)
  const { frames, droppedSamples } = await page.evaluate(() => {
    window.touchTiming.active = false
    return { frames: window.touchTiming.frames, droppedSamples: window.touchTiming.droppedSamples }
  })
  const capture = await recording.stop({ through: settled.now, timeoutMs: 3_000 })
  const { rows } = await scoreScreencast(page, capture, { context: viewport, createScorer: createMobileScorer })
  await recording.dispose()
  recording = undefined
  const scrollStart = steps[0].before.now
  const scrollEnd = steps.at(-1).after.now
  const scrollImages = rows.filter(row => row.t >= scrollStart && row.t <= scrollEnd)
  const timingGaps = frames.slice(1).map((frame, index) => frame.time - frames[index].time)
  const phases = steps.map(({ direction, before, after }) => {
    const images = scrollImages.filter(frame => frame.t >= before.now && frame.t <= after.now)
    const scrollSamples = frames.filter(frame => frame.at >= before.now && frame.at <= after.now)
    const timeline = [{ at: before.now, scrollTop: before.scrollTop }, ...scrollSamples, { at: after.now, scrollTop: after.scrollTop }]
    const sampleGaps = timeline.slice(1).map((frame, index) => frame.at - timeline[index].at)
    return {
      direction, delta: after.scrollTop - before.scrollTop, durationMs: after.now - before.now,
      scrollSamples: scrollSamples.length, longestScrollSampleGapMs: Math.max(...sampleGaps),
      maximumReverseExcursionPx: maximumReverseExcursion(timeline.map(sample => sample.scrollTop), -direction),
      images: images.length, visibleScenes: after.scene, advancingVisibleVideo: latestMedia(before, after),
      visibleVideo: after.visibleVideo,
      duringScrollMedia: summarizeSwipeMedia(scrollSamples, before.now, after.now),
      presenterPairs: summarizeTouch(images).presenterPairs,
      firstCard: { ...after.firstCard, focused: after.checkboxFocused, sameInput: after.sameInput, checked: after.checked, scrollTop: after.scrollTop },
    }
  })
  const finalVisibleAdvancingVideoRows = latestMedia(mediaBefore, settled)
  const mediaSamples = phases.map(phase => phase.duringScrollMedia)
  const concurrentWindows = mediaSamples.reduce((total, sample) => total + sample.concurrentWindows, 0)
  const result = {
    elapsedMs: scrollEnd - scrollStart,
    settled,
    phases,
    animationFrames: frames.length,
    droppedSamples,
    gapsOver50Ms: timingGaps.filter(gap => gap > 50).length,
    longestAnimationGapMs: Math.max(0, ...timingGaps),
    finalVisibleAdvancingVideoRows,
    postScrollLiveness: {
      plannedWindowMs: 350, observedWindowMs: settled.now - mediaBefore.now,
      pass: finalVisibleAdvancingVideoRows.length >= 2,
      outcome: finalVisibleAdvancingVideoRows.length >= 2 ? 'concurrent playback observed' : 'two advancing clips not observed',
    },
    duringScrollMedia: {
      outcome: concurrentWindows > 0 ? 'concurrent playback observed' : 'unverified: concurrent playback not observed',
      swipesWithConcurrency: mediaSamples.filter(sample => sample.concurrentWindows > 0).length,
      observedMotionWindows: mediaSamples.reduce((total, sample) => total + sample.observedMotionWindows, 0),
      eligibleMotionWindows: mediaSamples.reduce((total, sample) => total + sample.eligibleMotionWindows, 0),
      concurrentWindows,
      concurrentObservationMs: mediaSamples.reduce((total, sample) => total + sample.concurrentObservationMs, 0),
    },
    pixels: summarizeTouch(scrollImages),
  }
  return { result, beforeScrollImages: rows.filter(row => row.t < scrollStart) }
}

function checkTouch(touch, viewport, label) {
  const pixels = touch.pixels
  assert.deepEqual(touch.settled.viewport, viewport, `${label}: viewport changed during the recording`)
  assert.equal(touch.droppedSamples, 0, `${label}: the scroll sampler exceeded its capacity`)
  for (const phase of touch.phases) {
    assert.ok(phase.scrollSamples >= 2, `${label}: a touch phase lacks intermediate scroll samples`)
    assert.ok(phase.maximumReverseExcursionPx <= MAX_REVERSE_CSS_PX,
      `${label}: a straight touch phase reversed ${phase.maximumReverseExcursionPx}px`)
    assert.ok(phase.delta * -phase.direction > 80, `${label}: a touch phase did not scroll in the requested direction`)
    assert.ok(phase.images > 0, `${label}: a touch phase has no compositor image`)
  }
  assert.ok(pixels.readable >= 20, `${label}: too few readable touch images`)
  assert.deepEqual(pixels.missing, [], `${label}: a visible card was missing`)
  assert.ok(pixels.markerPhases.reference.length >= 2 && pixels.markerPhases.cards.length >= 2, `${label}: the recording lacks visible HTML phase changes`)
  assert.ok(pixels.maxDriftPx <= 3, `${label}: observed full stripes drifted more than 3 CSS px`)
  assert.ok(pixels.maxStaleObservedMs <= 300, `${label}: observed stale card did not recover within one marker period`)
}

async function pausePreviouslyPlayingVideos(page) {
  await page.waitForFunction(() => {
    const { halfVisible, media } = window.touchProbe
    return [...halfVisible.keys()].filter(row => (media.get(row) ?? 0) > 0).length >= 2
  }, { timeout: 15_000 })
  return page.evaluate(async () => {
    const { halfVisible, media, videos } = window.touchProbe
    const warmedRows = [...halfVisible.keys()].filter(row => (media.get(row) ?? 0) > 0)
    for (const video of videos.values()) {
      video.autoplay = false
      video.pause()
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return warmedRows
  })
}

function feedbackPair(rows, input) {
  if (input?.frame == null) return null
  const unchecked = rows.findLast(row => row.pageFrame !== null && row.pageFrame <= input.frame && row.value?.feedback === false)
  const checked = unchecked && rows.find(row => row.pageFrame !== null && row.pageFrame >= input.frame &&
    row.index > unchecked.index && row.value?.feedback === true)
  return checked ? { uncheckedFrame: unchecked.pageFrame, checkedFrame: checked.pageFrame, checkedAt: checked.t } : null
}

async function awaitEnhanced(page, initialViewport, requireFirstCard) {
  try {
    await page.waitForFunction(requireFirstCard => {
      const probe = window.touchProbe
      const bounds = document.getElementById('scroller').getBoundingClientRect()
      const rows = [...document.querySelectorAll('.row')]
      const visible = rows.filter((element, index) => {
        const rect = element.getBoundingClientRect()
        return probe.scene.has(index) && rect.bottom > bounds.top && rect.top < bounds.bottom
      })
      return visible.length >= 2 && (!requireFirstCard || probe.scene.has(0))
    }, { polling: 200, timeout: 15_000 }, requireFirstCard)
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error
    return null
  }
  const viewport = await browserState(page)
  assert.deepEqual(viewport.viewport, initialViewport, 'Viewport changed before the enhanced phase')
  return viewport
}

function assessFocusedReturn(afterTap, start, enhanced, settled) {
  if (blurBeforeEnhanced) return { outcome: 'diagnostic blur; natural focus unverified' }
  if (!afterTap.checkboxFocused) return { outcome: 'unverified: the native tap did not focus the checkbox' }
  if (!enhanced) return { outcome: 'unverified: no enhanced scroll with the focused card on scene' }
  const boundary = enhanced.phases.find(phase => phase.firstCard.bottomInViewport < -DEFAULT_KEEP_MARGIN_CSS_PX)?.firstCard
  const { inScene, inputInCapture, firstReceiptAt } = start.firstCard
  const startedInScene = inScene && inputInCapture && firstReceiptAt !== null && start.sameInput && start.checked && start.checkboxFocused
  const returnedFocused = boundary?.sameInput && boundary.checked && boundary.focused && boundary.inputOnPage && !boundary.inScene
  const pass = Boolean(startedInScene && returnedFocused && settled.checkboxFocused && settled.sameInput)
  const sceneStart = { ...start.firstCard, focused: start.checkboxFocused, sameInput: start.sameInput, checked: start.checked }
  return { outcome: pass ? 'retained focus through offscreen scene release' : 'failed focused offscreen release', pass, sceneStart, boundary }
}

try {
  server = await serveMobileFixture({ dist, visibleMedia, nativeLazy })
  const { port } = server
  browser = await connect(port)
  page = await browser.newPage()
  await page.bringToFront()
  const errors = []
  const consoleDiagnostics = []
  page.on('pageerror', error => errors.push(error.message))
  if (traceStartup) page.on('console', message => {
    if (['error', 'warning'].includes(message.type()) && consoleDiagnostics.length < 12) consoleDiagnostics.push(message.text())
  })
  if (!android) {
    await page.setViewport({ width: 390, height: 760, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
    await page.emulateCPUThrottling(4)
    await page.emulateNetworkConditions({ download: 200_000, upload: 90_000, latency: 150 })
  }
  await page.setCacheEnabled(false)
  await page.evaluateOnNewDocument(observeTiming)
  if (traceStartup || heldAdapter) await page.evaluateOnNewDocument(observeAdapter, { trace: traceStartup, hold: heldAdapter })
  const client = await page.createCDPSession()
  const requests = traceStartup ? await collectStartupRequests(client) : null
  await page.goto(`http://127.0.0.1:${port}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.touchProbe?.firstUsableAt != null)
  if (traceStartup) await page.evaluate(observeScrollJumps)
  const initial = await browserState(page)
  if (heldAdapter) await page.waitForFunction(() => window.mobileAdapterTrace?.records.some(record => record.resolved !== undefined), { timeout: 15_000 })
  await startRecording(page)
  await tapCheckbox(client, page)
  const afterTap = await browserState(page)
  if (heldAdapter) await page.evaluate(() => window.mobileAdapterTrace?.release())
  const pausedAfterVisibleFrames = pausedMediaControl ? await pausePreviouslyPlayingVideos(page) : undefined
  await pause(180)
  const startup = await recordTouch(client, page, initial.viewport)
  const firstInput = afterTap.firstInput
  const feedback = feedbackPair(startup.beforeScrollImages, firstInput)
  const ordering = afterTap.rendererAt === null || (firstInput && firstInput.at < afterTap.rendererAt) ? 'input before renderer ready' : 'renderer ready before input'
  const timing = await page.evaluate(() => ({ events: window.touchTiming.events, paint: window.touchTiming.firstPaint }))
  const naturalFocusEstablished = !blurBeforeEnhanced && afterTap.checkboxFocused
  const enhancedStart = initial.nativeCapture ? await awaitEnhanced(page, initial.viewport, naturalFocusEstablished) : null
  let enhanced = null
  if (enhancedStart) {
    if (blurBeforeEnhanced) await page.evaluate(() => window.touchProbe.original.blur())
    await startRecording(page)
    await pause(85)
    enhanced = (await recordTouch(client, page, initial.viewport)).result
  }
  const settled = await browserState(page)
  const videoArrival = await page.evaluate(readVideoArrival)
  const focusedReturn = assessFocusedReturn(afterTap, enhancedStart, enhanced, settled)
  const enhancement = !enhanced ? 'unverified: no visible scene receipts during readiness window'
    : enhanced.phases.some(phase => phase.presenterPairs.scene === 0) ? 'unverified: at least one touch phase lacks witnessed scene pixels'
    : enhanced.pixels.presenterPairs.unknown > 0 ? 'partial: unknown presenter in sampled images'
    : enhanced.pixels.presenterPairs.native > 0 ? 'mixed: witnessed scene and native fallback'
    : enhanced.pixels.pageGaps || enhanced.pixels.readable !== enhanced.pixels.images ? 'partial: witnessed scene, incomplete recording'
    : 'witnessed scene throughout scored touch images'
  const report = {
    mode: android ? 'ADB-connected Android Chrome' : 'throttled desktop Chrome mobile emulation',
    ...(android ? { phone: deviceFacts } : { cpuSlowdown: 4, latencyMs: 150, downloadBytesPerSecond: 200_000, uploadBytesPerSecond: 90_000 }),
    browser: await browser.version(), dist, viewport: initial.viewport,
    mediaPolicy: nativeLazy ? 'native lazy distant videos' : visibleMedia ? 'initial visible rows and near native rows on approach' : 'eager from SSR',
    adapterDelivery: heldAdapter ? 'deliberately held until after tap' : 'undelayed',
    enhancedFocusCondition: blurBeforeEnhanced ? 'diagnostic blur of original checkbox before enhanced scroll' : 'natural browser focus',
    initial, afterTap, settled, ordering, feedback, focusedReturn,
    inputToObservedCheckedImageMs: feedback && firstInput ? feedback.checkedAt - afterTap.navigationOrigin - firstInput.at : null,
    timing, enhancement, videoArrival, pausedAfterVisibleFrames, startupTouch: startup.result, enhancedTouch: enhanced, pageErrors: errors,
    startupTrace: requests ? {
      browser: await browserStartupTrace(page), requests: requests(), consoleDiagnostics,
      scrollJumps: await page.evaluate(() => window.mobileScrollJumps),
    } : undefined,
  }
  console.log(JSON.stringify(report, null, 2))
  assert.deepEqual(errors, [])
  const retained = initial.sameInput && !initial.checked && firstInput?.trusted === true && firstInput.checked && settled.sameInput && settled.checked
  assert.ok(retained, 'First touch did not reach or survive on the original checkbox')
  assert.ok(feedback, 'No causal unchecked-to-checked image pair was observed before scroll')
  if (heldAdapter) assert.equal(ordering, 'input before renderer ready')
  checkTouch(startup.result, initial.viewport, 'startup')
  assert.notEqual(focusedReturn.pass, false, 'The same focused checkbox must return to the page after the card leaves scene residency')
  if (enhanced) checkTouch(enhanced, initial.viewport, 'enhanced')
  if (pausedMediaControl) {
    assert.equal(startup.result.duringScrollMedia.concurrentWindows, 0, 'Previously decoded paused videos counted as playing')
    if (enhanced) assert.equal(enhanced.duringScrollMedia.concurrentWindows, 0, 'Paused scene videos counted as playing')
  }
} finally {
  const release = [
    () => recording?.dispose(),
    () => page?.close(),
    () => android ? browser?.disconnect() : browser?.close(),
    () => server?.close(),
    ...cleanup.reverse(),
  ]
  for (const close of release) {
    try {
      await close()
    } catch (error) {
      console.error(error)
      process.exitCode = 1
    }
  }
}
