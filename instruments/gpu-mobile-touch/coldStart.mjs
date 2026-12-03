import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { createScreencastRecorder, scoreScreencast } from '../screencastRecording.ts'
import { createMobileScorer } from './score.ts'
import { readMobileState, readVideoArrival } from './fixtureState.mjs'
import { checkMovieScorer } from './checkMovieScorer.mjs'

const origin = new URL(process.argv[2])
assert.equal(origin.protocol, 'https:')
const output = process.argv[3]
assert.ok(output, 'Pass the private HTTPS origin and an output directory')
mkdirSync(output, { recursive: true })
const viewport = { width: 390, height: 760, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
const blocks = [
  ['eager', 'nearby'],
  ['nearby', 'eager'],
  ['eager', 'nearby'],
]

async function run(policy, block) {
  const browser = await puppeteer.launch({
    executablePath: requireChrome(),
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--autoplay-policy=no-user-gesture-required',
    ],
  })
  let recording
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const client = await page.createCDPSession()
    const mediaRequests = []
    await client.send('Network.enable')
    client.on('Network.requestWillBeSent', (event) => {
      if (new URL(event.request.url).pathname === '/film.mp4')
        mediaRequests.push({ time: event.wallTime, range: event.request.headers.Range ?? null })
    })
    await page.setViewport(viewport)
    await page.emulateCPUThrottling(4)
    await page.emulateNetworkConditions({ download: 200000, upload: 90000, latency: 150 })
    await page.setCacheEnabled(false)
    await page.goto(new URL('/?media=' + policy, origin).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => window.touchProbe?.firstUsableAt != null)
    const setup = await page.evaluate(() => {
      const movies = {}
      for (const [row, video] of window.touchProbe.videos) {
        const rect = video.getBoundingClientRect()
        const mark = video.closest('.row').querySelector(':scope > .marks').getBoundingClientRect()
        const width = Math.min(rect.width, (rect.height * 320) / 180)
        const height = (width * 180) / 320
        const top = rect.top + (rect.height - height) / 2
        const clipBottom = video.closest('.card').getBoundingClientRect().bottom
        movies[row] = {
          x: rect.left + (rect.width - width) / 2,
          fromMark: top - mark.top - mark.height / 2,
          width,
          height,
          visibleHeight: Math.min(height, clipBottom - top),
        }
      }
      const nav = performance.getEntriesByType('navigation')[0]
      return {
        movieBoxes: movies,
        origin: performance.timeOrigin,
        protocol: nav.nextHopProtocol,
        secure: isSecureContext,
        variant: document.querySelector('#cards').dataset.visibleMedia,
        usableAt: window.touchProbe.firstUsableAt,
        assigned: [...window.touchProbe.videos].filter(([, v]) => v.hasAttribute('src')).map(([row]) => row),
        bundle: [...document.querySelectorAll('script[src]')].map((s) => new URL(s.src).pathname),
      }
    })
    assert.equal(setup.protocol, 'h2')
    assert.equal(setup.secure, true)
    assert.equal(setup.variant, String(policy === 'nearby'))
    assert.deepEqual(setup.assigned, policy === 'nearby' ? [0, 1, 3] : [0, 1, 3, 6, 9, 13, 16])
    recording = await createScreencastRecorder(page, {
      format: 'png',
      everyNthFrame: 1,
      maxWidth: 430,
      maxHeight: 900,
    })
    await recording.start()
    await page.waitForFunction(() => window.__screencastClock.current() !== null)
    const tap = await page.$eval('#first-tap', (e) => {
      const r = e.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tap] })
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForFunction(() => window.touchProbe.firstInput?.trusted)
    await page.waitForFunction(() => window.touchProbe.scene.has(0), { timeout: 65000 })
    await pause(260)
    const arrivals = []
    for (const row of [6, 9, 13]) {
      const at = await page.evaluate((row) => {
        const list = document.getElementById('scroller')
        const target = list.querySelectorAll('.row')[row]
        list.scrollTop += target.getBoundingClientRect().top - list.getBoundingClientRect().top - 36
        return performance.now()
      }, row)
      arrivals.push({ row, at })
      await pause(1350)
    }
    const end = await page.evaluate(readMobileState)
    const capture = await recording.stop({ through: end.now, timeoutMs: 4500 })
    const { rows } = await scoreScreencast(page, capture, {
      context: { ...viewport, movieBoxes: setup.movieBoxes },
      createScorer: createMobileScorer,
    })
    const frames = rows.map((f) => ({
      at: f.t - setup.origin,
      id: f.pageFrame,
      feedback: f.value?.feedback,
      firstScene: f.value?.cards.some(
        (c) =>
          c.row === 0 &&
          c.full &&
          c.presenter === 'scene' &&
          c.phase !== null &&
          f.value.reference.some(
            (r) => r.row === 0 && r.full && r.phase === c.phase && Math.abs(r.y - c.y) <= 3,
          ),
      ),
      movies: f.value?.movies ?? {},
    }))
    const input = end.firstInput
    const before = frames.findLast(
      (f) => f.id !== null && f.id <= input.frame && f.feedback === false && f.at <= input.at,
    )
    const after = frames.find(
      (f) => f.id !== null && f.id >= input.frame && f.at >= input.at && f.feedback === true,
    )
    const effect = frames.find((f) => f.firstScene && f.feedback)
    const incoming = arrivals.map(({ row, at }, i) => {
      const limit = arrivals[i + 1]?.at ?? end.now - setup.origin
      const visible = frames.filter((f) => f.at >= at && f.at < limit && Object.hasOwn(f.movies, row))
      const picture = visible.find((f) => Number.isInteger(f.movies[row]))
      return {
        row,
        at,
        first: visible[0]?.movies[row] ?? 'unobserved',
        firstAt: visible[0]?.at ?? null,
        firstPictureMs: picture ? picture.at - at : null,
      }
    })
    const firstExposure = [6, 9, 13, 16].map((row) => {
      const observations = frames.filter((frame) => Object.hasOwn(frame.movies, row))
      const first = observations[0]
      const firstPicture = observations.find((frame) => Number.isInteger(frame.movies[row]))
      return {
        row,
        first: first?.movies[row] ?? 'unobserved',
        firstAt: first?.at ?? null,
        untilPictureMs: first && firstPicture ? firstPicture.at - first.at : null,
      }
    })
    const resources = await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((e) => /gpuEngine-|film\.mp4/.test(e.name))
        .map((e) => ({
          file: new URL(e.name).pathname,
          protocol: e.nextHopProtocol,
          start: e.startTime,
          request: e.requestStart,
          end: e.responseEnd,
          bytes: e.encodedBodySize,
        })),
    )
    const data = {
      policy,
      block,
      browser: await browser.version(),
      setup,
      input,
      renderer: end.rendererAt,
      receipt: end.firstSceneAt,
      checked: end.checked,
      original: end.sameInput,
      firstCheckedPixels: after?.at ?? null,
      feedbackMs: after ? after.at - input.at : null,
      firstEffectMs: effect?.at ?? null,
      frameBefore: before?.at ?? null,
      incoming,
      firstExposure,
      mediaRequests,
      resources,
      errors,
      frames,
      videoVisits: await page.evaluate(readVideoArrival),
    }
    writeFileSync(path.join(output, `${block}-${policy}.json`), JSON.stringify(data))
    assert.ok(
      input.trusted && input.checked && end.sameInput && end.checked && input.at < end.rendererAt,
      'Invalid pre-ready native input',
    )
    assert.ok(before && after && effect, 'Missing unchecked/checked/scene image evidence')
    assert.deepEqual(errors, [])
    if (block === 1 && policy === 'eager') await checkMovieScorer(page)
    console.log(
      JSON.stringify({
        policy,
        block,
        feedbackMs: data.feedbackMs,
        firstEffectMs: data.firstEffectMs,
        incoming,
      }),
    )
  } finally {
    try {
      await recording?.dispose()
    } finally {
      await browser.close()
    }
  }
}
for (const [index, order] of blocks.entries()) for (const policy of order) await run(policy, index + 1)
