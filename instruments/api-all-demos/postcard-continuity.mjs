// Postcard continuity probe — the postcard's handoffs between page and scene,
// judged by main-thread frame gaps and, when recorded, by the pixels beside the card.
//
// The law: across every handoff in a run of flips, the card's layout does not
// drift, the main thread does not stall a frame past the budget, and the strips
// of pixels beside the card, which hold the card's shadow, do not jump between
// the images before and after a handoff. Pointer-held lighting removes light
// drift from the handoff comparison. A recorded run records through
// platformRecorder (BeginFrame control on Linux, a screencast with a page clock
// strip on macOS) and counts an image only when the clock strip names its page
// frame. A recording that skips a page frame between the first flip and the
// last is refused and made again, up to RECORD_ATTEMPTS times, and then the probe
// fails (instruments/recordPageFrames.mjs). A handoff is placed among the images
// by page frame, never by a screencast timestamp: hosted Linux image timestamps
// ran 80+ ms ahead of their page frames (2026-12-01). This probe recorded with a
// raw Page.startScreencast and compared those timestamps with performance.now(),
// so a skipped frame, where a one-frame fault hides, went unseen.
//
// A handoff happens in the page frame the clock names when the scene's page
// layer changes visibility. The image of that page frame may or may not show it,
// so the boundary is the larger difference of the two image pairs either side of
// that image. A single-frame spike is the most that going through a frame
// exceeds going straight between its neighbours, within two frames of the first
// image after the handoff. Both fail above BOUNDARY_MAE. A lasting step that
// first shows two or more page frames after the handoff escapes both rules.
//
// The pixels judged are the strips beside the card, below the clock strip
// (CLOCK_CLEAR_Y), minus the card's controls and the clock's corner pixel. The
// frame gap and layout checks read the page's own animation frames. A run
// without recording (POSTCARD_RECORD=0) judges only those, on an ordinary Chrome
// with no clock strip: on Linux the recorder paces page frames by BeginFrame,
// and the frame gap budget would measure that pacing instead of the page.
//
// Limits: the images are PNG screencast frames, so a change the compositor makes
// between page frames is judged only in the images that happen to show it. The
// frame gaps are the page's requestAnimationFrame times, not display times.
//
// recordPageFrames.mjs owns the recording and its coverage; this probe owns the
// flips, the in-page frame record, the strip comparison and the budgets. The
// recorder always launches headless; TEST_DPR sets the density (chromeViewport.mjs).
//
//   API_LAB_URL  a running lab to measure instead of starting one
//   API_PROOF_OUTPUT  the evidence folder: record.json, pixels.json, one PNG per recorded page frame
//   POSTCARD_INPUT=pointer  flips with trusted pointer clicks; the light is not held
//   POSTCARD_RECORD=0|1  records images and compares pixels (default 1, 0 with pointer input)
//   POSTCARD_CYCLES  flips to the scene and back (6, 3 with pointer input)
//   POSTCARD_CANVAS=fixed  pins the postcard canvas to the viewport
//   POSTCARD_TRACE=1  saves trace.json and cpu.json; profiling changes timing
//   HEADED=1  with POSTCARD_RECORD=0, runs a visible Chrome
//   POSTCARD_CONTINUITY_FAULT=drop-frame  with recording, records no image of one page frame, which must fail the probe

import { tmpdir } from 'node:os'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createServer } from 'vite'
import { setChromeViewport } from '../chromeViewport.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import puppeteer from 'puppeteer-core'
import { requireChrome } from '../findChrome.mjs'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { CLOCK_CLEAR_Y, recordPageFrames, recordWithRetries, requireClearOfClock } from '../recordPageFrames.mjs'

const output = process.env.API_PROOF_OUTPUT ?? path.join(tmpdir(), 'munari-api/evidence/postcard')
const pointerInput = process.env.POSTCARD_INPUT === 'pointer'
const recordPixels = process.env.POSTCARD_RECORD ? process.env.POSTCARD_RECORD === '1' : !pointerInput
const dropFrame = process.env.POSTCARD_CONTINUITY_FAULT === 'drop-frame'
const cycles = Number(process.env.POSTCARD_CYCLES ?? (pointerInput ? 3 : 6))
if (!Number.isInteger(cycles) || cycles < 1) throw new Error('POSTCARD_CYCLES must be a positive integer')
if (dropFrame && !recordPixels) throw new Error('POSTCARD_CONTINUITY_FAULT=drop-frame needs a recorded run: nothing is recorded without it')
// Mean absolute difference, in levels per channel, that a handoff may add
// between neighbouring images of the strips beside the card.
const BOUNDARY_MAE = 0.5
// A moving shadow must change the strips by more than this, or the run observed nothing.
const MIN_MOTION_MAE = 0.5
const MIN_SAMPLED_PIXELS = 1000
const LAYOUT_DRIFT_PX = 0.5
// Page frames the drive waits after the last flip: the spike rule reads two images
// after the final handoff, and the in-page frame record covers the frames past it.
const TAIL_FRAMES = 12
// Page frames recorded after the last one the drive waits for.
const FRAMES_AFTER = 4
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Runs in the page: serialized, so it reads no module scope. Keeps the sampled
// strip pixels of the first image of each page frame, because a second image of
// a spiked frame zeroes the spike measure; once all are in, finds
// each handoff's neighbouring images by page frame and compares them.
function createStripScorer(_reference, { box, exclude, holds, clearY }) {
  const samples = []
  let indices = null
  let size = null
  const sampledOffsets = (image, scale) => {
    const picked = []
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
      const px = x / scale
      const py = y / scale
      const beside = (px > box.right + 3 && px < box.right + 60 && py > box.top + 10 && py < box.bottom + 40)
        || (py > box.bottom + 3 && py < box.bottom + 45 && px > box.left + 20 && px < box.right + 60)
      const clockCorner = px >= innerWidth - 1 && py >= innerHeight - 1
      const onControl = exclude.some((r) => px >= r.left - 2 && px <= r.right + 2 && py >= r.top - 2 && py <= r.bottom + 2)
      if (beside && py >= clearY && !clockCorner && !onControl) picked.push((y * image.width + x) * 4)
    }
    return picked
  }
  const difference = (a, b) => {
    let sum = 0
    for (let i = 0; i < samples[a].bytes.length; i++) sum += Math.abs(samples[a].bytes[i] - samples[b].bytes[i])
    return sum / samples[a].bytes.length
  }
  return {
    inspect(image, frame) {
      if (frame.pageFrame === null) return null
      const scale = image.width / innerWidth
      if (Math.abs(image.height / innerHeight - scale) > 0.01) throw new Error('A recorded image is ' + image.width + ' x ' + image.height + ' px on a ' + innerWidth + ' x ' + innerHeight + ' page')
      if (indices === null) {
        indices = sampledOffsets(image, scale)
        size = image.width + 'x' + image.height
      } else if (size !== image.width + 'x' + image.height) throw new Error('Recorded images changed size from ' + size + ' to ' + image.width + 'x' + image.height)
      if (samples.at(-1)?.pageFrame !== frame.pageFrame) {
        const rgba = image.ctx.getImageData(0, 0, image.width, image.height).data
        const bytes = new Uint8Array(indices.length * 3)
        indices.forEach((offset, i) => bytes.set(rgba.subarray(offset, offset + 3), i * 3))
        samples.push({ pageFrame: frame.pageFrame, bytes })
      }
      return { time: window.__screencastClock.timeOf(frame.pageFrame), width: image.width }
    },
    summarize() {
      const checks = holds.map((hold) => {
        const after = samples.findIndex((s) => s.pageFrame > hold.pageFrame)
        const own = samples.findLastIndex((s) => s.pageFrame <= hold.pageFrame)
        const prior = samples.findLastIndex((s) => s.pageFrame < hold.pageFrame)
        if (after === -1) throw new Error('No recorded image shows a page frame after the handoff in page frame ' + hold.pageFrame)
        if (prior === -1) throw new Error('No recorded image shows a page frame before the handoff in page frame ' + hold.pageFrame)
        let spike = 0
        for (let i = Math.max(1, after - 2); i < Math.min(samples.length - 1, after + 3); i++) spike = Math.max(spike, (difference(i - 1, i) + difference(i, i + 1) - difference(i - 1, i + 1)) / 2)
        return { scene: hold.scene, time: hold.time, pageFrame: hold.pageFrame, before: own, after, boundaryMae: Math.max(difference(prior, own), difference(own, after)), singleFrameSpike: spike }
      })
      const result = {
        sampledPixels: indices === null ? 0 : indices.length,
        checks,
        maxBoundaryMae: Math.max(...checks.map((x) => x.boundaryMae)),
        maxSingleFrameSpike: Math.max(...checks.map((x) => x.singleFrameSpike)),
        peakMotionMae: Math.max(...samples.map((_, i) => difference(0, i))),
      }
      return result
    },
  }
}

let url = process.env.API_LAB_URL
let server
if (!url) {
  server = await createServer({ root: path.resolve(import.meta.dirname, '../../apps/lab'), logLevel: 'warn', server: { host: '127.0.0.1', port: 0 } })
  await server.listen()
  url = `http://127.0.0.1:${server.httpServer.address().port}`
}
await mkdir(output, { recursive: true })
const chromeArgs = [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']
const recorder = recordPixels ? platformRecorder() : null
const browser = recorder
  ? await recorder.launch(chromeArgs)
  : await puppeteer.launch({ defaultViewport: null, executablePath: requireChrome(), headless: process.env.HEADED !== '1', args: chromeArgs })

// Installs the in-page frame record: one entry per animation frame with the
// card's box and the page layer's visibility, and one hold per visibility change.
function installFrameRecord() {
  const holder = document.querySelector('.postcard-hero-holder')
  const page = holder.querySelector('[data-api-live]').parentElement
  const scroller = document.querySelector('.light-page')
  const record = { frames: [], holds: [], active: true, raf: 0, origin: performance.timeOrigin }
  let previous = 0
  let previousWall = 0
  let scene = page.style.visibility === 'hidden'
  const observer = new MutationObserver(() => {
    const next = page.style.visibility === 'hidden'
    if (next !== scene) { scene = next; record.holds.push({ time: performance.now(), scene: next, pageFrame: window.__screencastClock?.current() ?? null }) }
  })
  observer.observe(page, { attributes: true, attributeFilter: ['style'] })
  const tick = (time) => {
    const r = holder.getBoundingClientRect()
    const wall = performance.now()
    if (previousWall && wall - previousWall > 18) performance.mark('postcard-frame-gap')
    record.frames.push({ time, gap: previous ? time - previous : 0, wall, wallGap: previousWall ? wall - previousWall : 0, x: r.x, y: r.y + scroller.scrollTop, w: r.width, h: r.height, innerHeight: document.querySelector('.light-inner').getBoundingClientRect().height, noteHeight: document.querySelector('.postcard-note').getBoundingClientRect().height, scene })
    previous = time
    previousWall = wall
    if (record.active) record.raf = requestAnimationFrame(tick)
  }
  record.raf = requestAnimationFrame(tick)
  window.__postcardContinuity = record
  window.__stopPostcard = () => { record.active = false; cancelAnimationFrame(record.raf); observer.disconnect() }
}

async function plainPage() {
  const page = await browser.newPage()
  return { page, close: () => page.close() }
}

const animationFrames = (page, count) => page.evaluate((frames) => new Promise((resolve) => {
  let left = frames
  const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
  requestAnimationFrame(step)
}), count)

/**
 * One run of flips on a fresh page. Returns the in-page frame record, and the
 * recording when recorded. Throws IncompleteScreencastError when the recording
 * skipped a page frame.
 */
async function continuityOnce() {
  const opened = recorder ? await recorder.openPage(browser) : await plainPage()
  const { page } = opened
  try {
    await setChromeViewport(page, { width: 1200, height: 900 })
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio }))
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(url + '/?scene=postcard&framed', { waitUntil: 'load' })
    await page.waitForFunction(() => document.querySelector('.postcard-hero-holder [data-api-live]'))
    if (process.env.POSTCARD_CANVAS === 'fixed') await page.$eval('.postcard-canvas', (element) => Object.assign(element.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', transform: 'none' }))
    await page.evaluate(() => document.fonts.ready)
    await page.evaluate(() => {
      const scroller = document.querySelector('.light-page')
      scroller.scrollTop += document.querySelector('.postcard-hero').getBoundingClientRect().top - 80
    })
    await page.waitForFunction(() => {
      const r = document.querySelector('.postcard-hero-holder').getBoundingClientRect()
      return r.top > 0 && r.bottom < innerHeight
    })
    if (!await page.evaluate(() => 'drawElementImage' in document.createElement('canvas').getContext('2d'))) throw new Error('HTML capture is required')
    const light = await page.$('.light-handle')
    const lightBox = await light.boundingBox()
    if (!pointerInput) {
      await page.mouse.move(lightBox.x + lightBox.width / 2, lightBox.y + lightBox.height / 2)
      await page.mouse.down()
      await page.mouse.move(550, 100, { steps: 5 })
    }
    const flip = async (scene) => {
      if (pointerInput) await page.click('.postcard-hero-row button')
      else await page.evaluate(() => document.querySelector('.postcard-hero-row button').click())
      await page.waitForFunction((wanted) => document.querySelector('.postcard-hero-row .postcard-status').dataset.gl === String(wanted), { timeout: 10000 }, scene)
    }
    await flip(true)
    await page.waitForFunction(() => {
      const original = document.querySelector('.postcard-hero-holder [data-api-live]')
      return Boolean(original?.closest('canvas'))
    })
    // One full launch establishes the initial material and capture setup.
    await sleep(1300)
    await flip(false)
    await animationFrames(page, 2)
    await page.evaluate(installFrameRecord)
    const box = await page.$eval('.postcard-hero-holder', (element) => element.getBoundingClientRect().toJSON())
    const exclude = await page.$$eval('.postcard-hero-row', (elements) => elements.map((element) => element.getBoundingClientRect().toJSON()))
    if (recordPixels) requireClearOfClock({ y: Math.min(box.top + 10, box.bottom + 3) }, 'postcard-continuity')
    async function drive() {
      const client = process.env.POSTCARD_TRACE === '1' ? await page.createCDPSession() : null
      if (client) {
        await client.send('Profiler.enable')
        await client.send('Profiler.setSamplingInterval', { interval: 100 })
        await client.send('Profiler.start')
        await page.tracing.start({ path: path.join(output, 'trace.json'), categories: ['devtools.timeline', 'v8.execute', 'blink.user_timing'] })
      }
      for (let cycle = 0; cycle < cycles; cycle++) {
        await flip(true)
        await sleep(1250)
        await flip(false)
        await animationFrames(page, 2)
      }
      await animationFrames(page, TAIL_FRAMES)
      const record = await page.evaluate(() => { window.__stopPostcard(); return window.__postcardContinuity })
      if (client) {
        await page.tracing.stop()
        const { profile } = await client.send('Profiler.stop')
        await writeFile(path.join(output, 'cpu.json'), JSON.stringify(profile))
        await client.detach()
      }
      if (!pointerInput) await page.mouse.up()
      return record
    }
    if (!recordPixels) return { record: await drive(), recording: null, errors, viewport, box, exclude }
    const recording = await recordPageFrames(opened, {
      framesAfter: FRAMES_AFTER,
      dropMiddlePageFrame: dropFrame,
      pageErrors: errors,
      drive,
      scorerFor: (record) => {
        if (record.holds.some((hold) => hold.pageFrame === null)) throw new Error('A handoff happened before the page clock named a page frame')
        return { context: { box, exclude, holds: record.holds, clearY: CLOCK_CLEAR_Y }, createScorer: createStripScorer }
      },
    })
    return { record: recording.driven, recording, errors, viewport, box, exclude }
  } finally {
    await opened.close()
  }
}

try {
  const { value: { record, recording, errors, viewport, box, exclude }, refusals } = recordPixels
    ? await recordWithRetries('postcard-continuity', continuityOnce)
    : { value: await continuityOnce(), refusals: 0 }
  const gaps = record.frames.filter((frame) => frame.gap > 0).map((frame) => frame.gap).sort((a, b) => a - b)
  const period = gaps[Math.floor(gaps.length / 2)]
  const near = record.frames.filter((frame) => record.holds.some((hold) => Math.min(Math.abs(frame.time - hold.time), Math.abs(frame.time - frame.gap - hold.time)) < 1000))
  const maxGap = Math.max(...near.map((frame) => frame.gap))
  const maxWallGap = Math.max(...near.map((frame) => frame.wallGap))
  const first = record.frames[0]
  const layoutDrift = Math.max(...record.frames.map((frame) => Math.max(Math.abs(frame.x - first.x), Math.abs(frame.y - first.y), Math.abs(frame.w - first.w), Math.abs(frame.h - first.h))))
  const rows = recording?.rows ?? []
  const result = {
    ...record, input: pointerInput ? 'trusted-pointer' : 'fixed-light', cycles, recordPixels, box, exclude, viewport,
    images: rows.map((row) => ({ index: row.index, pageFrame: row.pageFrame, time: row.value.time, width: row.value.width })),
    pageFrames: recording ? [recording.startFrame, recording.endFrame] : null, refusedRecordings: refusals,
    errors, period, frameGapBudget: 2 * period + 2, maxGap, maxWallGap, layoutDrift, browser: await browser.version(),
  }
  await writeFile(path.join(output, 'record.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ holds: record.holds.length, compositedFrames: rows.length, pageFrames: result.pageFrames, refusedRecordings: refusals, period, maxGap, maxWallGap, budget: result.frameGapBudget, layoutDrift, errors }))
  if (recording) {
    const encoded = new Map(recording.capture.frames.map((frame) => [frame.index, frame.data]))
    for (const row of rows) await writeFile(path.join(output, `frame-${String(row.index).padStart(4, '0')}.png`), Buffer.from(encoded.get(row.index), 'base64'))
    const pixels = recording.summary
    if (pixels.sampledPixels < MIN_SAMPLED_PIXELS || pixels.peakMotionMae <= MIN_MOTION_MAE) throw new Error('The sampled strips did not observe a moving shadow')
    await writeFile(path.join(output, 'pixels.json'), JSON.stringify(pixels, null, 2))
    console.log(JSON.stringify({ maxBoundaryMae: pixels.maxBoundaryMae, maxSingleFrameSpike: pixels.maxSingleFrameSpike, sampledPixels: pixels.sampledPixels }))
    if (pixels.maxBoundaryMae > BOUNDARY_MAE || pixels.maxSingleFrameSpike > BOUNDARY_MAE) process.exitCode = 1
  }
  if (record.holds.length !== cycles * 2 || errors.length || layoutDrift > LAYOUT_DRIFT_PX || (!recordPixels && maxGap > result.frameGapBudget)) process.exitCode = 1
} finally {
  await browser.close()
  await server?.close()
}
