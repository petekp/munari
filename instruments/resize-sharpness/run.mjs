// Resize sharpness probe — the scene's copy of a Surface on each compositor
// frame after its box changes size in the scene.
//
// The law: once the paint of a resized Surface's new layout lands, its copy
// is as sharp as at rest, so it matches the page the Surface lands on. The
// capture store floats inside a density band while its box moves and is cut
// exact 100 ms after the last move (decisions.md #15). Before a resize from
// rest cut the store exact at once, a form grown from 111 to 111.5 px in the
// scene kept its 111-row store until that cut. Its copy was resampled, 3,597
// px off the landed page with its focus ring at 1,012 of 1,304 dark pixels,
// on every frame from the paint to the cut, on both bindings and engines
// (Apple M2, Chrome 159, 2026-12-07).
//
// For each binding and engine it records a screencast across the resize,
// lands, and scores the frames against a screencast frame of the landed page:
// the ring's dark pixels and the pixels past CHANNEL_DELTA. It logs each size
// the capture store takes and when. The first frame that differs from the
// one before the resize may hold the old raster carried into a re-cut store
// (#15): a paint of the older layout, so only its ring is judged, against
// the landed page's. Stretched over the new box, that ring had 1,016 of
// 1,304 dark pixels (2026-12-07). It fails when that ring is off, when any
// later frame differs from the landed page, or when no frame matches it
// before the settle cut.
//
// Each case runs on a form with no outer chrome and on one whose outline
// paints outside its border box ("/outline"), whose capture is padded
// (decisions.md #97): there a carried raster also holds the old outline.
//
// The recording is made on the platform recorder (BeginFrame control on Linux,
// a screencast with a page clock strip on macOS) and must show every page frame
// from before the resize to the end (instruments/recordPageFrames.mjs). A
// recording that skips one is refused and made again, up to RECORD_ATTEMPTS
// times, and then the probe fails. A frame is timed by the page clock, in ms
// from the frame the resize was made on, never by a screencast timestamp. The
// landed page's reference is one image from a second, short recording; it
// needs no coverage. The clock strip draws at the viewport's top left, outside
// the cropped region.
//
// Limits: device scale 1 only, one grow of half a pixel, and a change the
// compositor makes between page frames is judged only in the images that
// happen to show it. The cropped region is fixed before the resize from the
// form's box one pixel taller, so it also holds the row the grow adds.
//
//   RESIZE_SHARPNESS_ONLY  regex over case names, such as gpu/native or gpu/native/outline
//   RESIZE_SHARPNESS_FAULT=drop-frame  records no image of one page frame, which must fail the probe

import assert from 'node:assert/strict'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { requireChrome } from '../findChrome.mjs'
import {
  captureFidelityFixturePlugin, clipOf, enterScene, loadFixture, measure, score,
  FRACTIONAL_NOTE, GPU_FIXTURE, RING_SHARE, ROOT_FIXTURE, WHOLE_NOTE,
} from '../gpu-runtime/captureFidelityCheck.mjs'
import { HANDOFF_BROWSER_ARGS } from '../gpu-runtime/captureFidelityHandoff.mjs'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { recordPageFrames, recordWithRetries, requireClearOfClock } from '../recordPageFrames.mjs'
import { scoreScreencast } from '../screencastRecording.ts'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const only = new RegExp(process.env.RESIZE_SHARPNESS_ONLY ?? '.')
const strict = process.env.STRICT_CAPABILITY === '1'
// Past the settle re-cut (100 ms) and its paint, so the recording holds the
// frames before and after it.
const RECORD_MS = 500
const BEFORE_CHANGE_MS = 250
// Page frames recorded after the last one the drive waits for.
const FRAMES_AFTER = 4
// The landed page needs one settled image, so it is recorded this long.
const LANDED_MS = 250
// The source cuts its store exact this long after the last move
// (decisions.md #15), so a match after it says nothing about the resize.
const SETTLE_MS = 100
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 }, plugins: [captureFidelityFixturePlugin] })
await server.listen()
const base = server.resolvedUrls?.local[0]?.replace(/\/$/, '')
if (!base) throw new Error('resize-sharpness: vite gave no local URL')

// Runs in the page: serialized, so it reads no module scope. Keeps the clip of
// every image, and once all are in encodes each as PNG with the page time of
// the frame it shows. An image of another size than the page shifts the clip.
function createCropScorer(_reference, { clip }) {
  const crops = []
  return {
    inspect(image, frame) {
      if (image.width !== innerWidth || image.height !== innerHeight) throw new Error(`A recorded image is ${image.width} x ${image.height} px on a ${innerWidth} x ${innerHeight} page`)
      const time = frame.pageFrame === null ? null : window.__screencastClock.timeOf(frame.pageFrame)
      crops.push({ index: frame.index, pageFrame: frame.pageFrame, time, pixels: image.ctx.getImageData(clip.x, clip.y, clip.width, clip.height) })
      return null
    },
    async summarize() {
      const encoded = []
      for (const crop of crops) {
        const canvas = new OffscreenCanvas(clip.width, clip.height)
        canvas.getContext('2d').putImageData(crop.pixels, 0, 0)
        const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
        let text = ''
        for (const byte of bytes) text += String.fromCharCode(byte)
        encoded.push({ index: crop.index, pageFrame: crop.pageFrame, time: crop.time, png: btoa(text) })
      }
      return encoded
    },
  }
}

/**
 * Every page frame from before the resize to its settle, cropped and scored
 * against the page the Surface lands on. Throws IncompleteScreencastError when
 * the recording skipped a page frame.
 */
async function resizeOnce(recorder, browser, helper, binding, engine, ink) {
  const route = binding === 'gpu' ? GPU_FIXTURE : ROOT_FIXTURE
  const opened = await recorder.openPage(browser)
  const { page } = opened
  try {
    const { errors, geometry: before } = await loadFixture(page, base, `engine=${engine}&note=${WHOLE_NOTE}&ink=${ink}`, route)
    if (strict && engine === 'native') {
      const capable = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
      assert.equal(capable, true, 'STRICT_CAPABILITY=1 requires html-in-canvas (CanvasDrawElement)')
    }
    await enterScene(page, true)
    await sleep(300)
    await page.evaluate(() => {
      const stores = []
      window.__resizeStores = stores
      new MutationObserver((records) => {
        for (const record of records) if (record.target instanceof HTMLCanvasElement) stores.push({ at: Date.now(), size: `${record.target.width}x${record.target.height}` })
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ['width', 'height'] })
    })
    // The resize grows the slot by half a pixel, so the clip is cut from a box one pixel taller.
    const clip = clipOf({ slot: { ...before.slot, h: before.slot.h + 1 } })
    requireClearOfClock(clip, `${binding}/${engine}`)
    const scorer = { context: { clip }, createScorer: createCropScorer }
    const recording = await recordPageFrames(opened, {
      framesAfter: FRAMES_AFTER,
      dropMiddlePageFrame: process.env.RESIZE_SHARPNESS_FAULT === 'drop-frame',
      pageErrors: errors,
      async drive() {
        await sleep(BEFORE_CHANGE_MS)
        const change = await page.evaluate((note) => {
          const frame = window.__screencastClock.current()
          const time = Number(document.timeline.currentTime)
          const at = Date.now()
          window.captureFidelityProof.setNote(note)
          return { frame, time, at }
        }, FRACTIONAL_NOTE[1])
        await sleep(RECORD_MS)
        return change
      },
      scorerFor: () => scorer,
    })
    const change = recording.driven
    await page.waitForFunction(() => window.captureFidelityProof.settled(), { timeout: 10_000 })
    const stores = await page.evaluate(() => window.__resizeStores)
    // In the scene the live form is scaled to its store, so it is measured on
    // the page it lands on.
    await enterScene(page, false)
    const geometry = await measure(page)
    assert.notEqual(geometry.formHeight % 1, 0, `${binding}/${engine}: the form grew from ${before.formHeight} to ${geometry.formHeight} px, a whole height`)
    // The reference is a recorded image too: a screenshot of the same page
    // differed from its screencast frames in about 8,000 of 41,000 pixels.
    const landed = await opened.record(() => sleep(LANDED_MS), FRAMES_AFTER, (capture) => scoreScreencast(page, capture, scorer))
    const reference = landed.summary.at(-1)?.png
    assert.ok(reference, `${binding}/${engine}: no image of the landed page was recorded`)
    const judged = new Set(recording.rows.map((row) => row.index))
    const crops = recording.summary.filter((crop) => judged.has(crop.index))
    const prior = crops.findLast((crop) => crop.pageFrame <= change.frame)
    assert.ok(prior, `${binding}/${engine}: no image showed a page frame before the resize`)
    const kept = [prior, ...crops.filter((crop) => crop.pageFrame > change.frame)].map((crop) => ({ at: crop.time - change.time, png: crop.png }))
    const [page0] = await score(helper, [reference], geometry, clip, 1, reference)
    const rows = (await score(helper, kept.map((frame) => frame.png), geometry, clip, 1, reference)).map((row, i) => ({ at: Math.round(kept[i].at), ring: row.ring, differing: row.differing }))
    assert.deepEqual(errors, [], `${binding}/${engine} errors: ${errors.join('; ')}`)
    return { pageRing: page0.ring, rows, stores: stores.map((store) => ({ at: store.at - change.at, size: store.size })), span: [recording.startFrame, recording.endFrame] }
  } finally {
    await opened.close()
  }
}

const matches = (row, pageRing) => row.differing === 0 && Math.abs(row.ring - pageRing) <= RING_SHARE * pageRing

const recorder = platformRecorder()
const browser = await recorder.launch(HANDOFF_BROWSER_ARGS)
// Scoring decodes images in a page of an ordinary browser, which a BeginFrame browser does not draw.
const scoringBrowser = await puppeteer.launch({ executablePath: requireChrome(), headless: true, args: process.env.CI ? ['--no-sandbox'] : [] })
const failures = []
let ran = 0
try {
  const helper = await scoringBrowser.newPage()
  for (const ink of ['none', 'outline']) for (const binding of ['gpu', 'root']) for (const engine of ['native', 'snapdom']) {
    const name = ink === 'none' ? `${binding}/${engine}` : `${binding}/${engine}/${ink}`
    if (!only.test(name)) continue
    ran++
    const { value: { pageRing, rows, stores, span }, refusals } = await recordWithRetries(`resize-sharpness ${name}`, () => resizeOnce(recorder, browser, helper, binding, engine, ink))
    // rows[0] is the last frame before the resize.
    const first = rows.findIndex((row) => row.ring !== rows[0].ring || row.differing !== rows[0].differing)
    const carried = first === -1 ? null : rows[first]
    const shown = first === -1 ? [] : rows.slice(first + 1)
    const carriedRingOff = carried !== null && Math.abs(carried.ring - pageRing) > RING_SHARE * pageRing
    const blurred = shown.filter((row) => !matches(row, pageRing))
    const sharpBeforeSettle = shown.some((row) => row.at < SETTLE_MS && matches(row, pageRing))
    console.log(`${blurred.length || !sharpBeforeSettle || carriedRingOff ? 'FAIL' : 'ok  '} ${name}: page ring ${pageRing}; page frames ${span[0]} to ${span[1]}, ${refusals} refused recordings; first changed frame ${carried ? `${carried.at}ms ring ${carried.ring} diff ${carried.differing}` : 'none'}; frames ${rows.map((row) => `${row.at}ms ring ${row.ring} diff ${row.differing}`).join(', ')}; stores ${stores.map((store) => `${store.at}ms ${store.size}`).join(', ') || 'none in the document'}`)
    if (!shown.length) failures.push(`${name}: no frame was recorded after the first one that showed the resize`)
    if (shown.length && !sharpBeforeSettle) failures.push(`${name}: no frame matched the landed page before the settle cut at ${SETTLE_MS} ms`)
    if (carriedRingOff) failures.push(`${name}: the carried frame's ring has ${carried.ring} dark pixels against ${pageRing} on the landed page`)
    if (blurred.length) failures.push(`${name}: ${blurred.length} of ${shown.length} frames after the resize differ from the landed page, the first at ${blurred[0].at} ms`)
  }
} finally {
  await browser.close()
  await scoringBrowser.close()
  await server.close()
}
console.log(`[resize-sharpness] ${ran} cases, ${failures.length} failing${failures.length ? `:\n  ${failures.join('\n  ')}` : ''}`)
if (ran === 0) throw new Error('resize-sharpness: no case ran')
process.exitCode = failures.length ? 1 : 0
