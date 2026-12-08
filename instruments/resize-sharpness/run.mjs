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
// Limits: device scale 1 only, one grow of half a pixel, and the screencast
// can skip compositor frames. Screencast timestamps are the compositor's, on
// the same clock as the page's Date.now() locally.
//
//   RESIZE_SHARPNESS_ONLY  regex over case names, such as gpu/native or gpu/native/outline

import assert from 'node:assert/strict'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import {
  captureFidelityFixturePlugin, clipOf, cropFrames, enterScene, measure, openFixture, score,
  FRACTIONAL_NOTE, GPU_FIXTURE, RING_SHARE, ROOT_FIXTURE, WHOLE_NOTE,
} from '../gpu-runtime/captureFidelityCheck.mjs'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const only = new RegExp(process.env.RESIZE_SHARPNESS_ONLY ?? '.')
const strict = process.env.STRICT_CAPABILITY === '1'
// Past the settle re-cut (100 ms) and its paint, so the recording holds the
// frames before and after it.
const RECORD_MS = 500
// The source cuts its store exact this long after the last move
// (decisions.md #15), so a match after it says nothing about the resize.
const SETTLE_MS = 100
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 }, plugins: [captureFidelityFixturePlugin] })
await server.listen()
const base = server.resolvedUrls?.local[0]?.replace(/\/$/, '')
if (!base) throw new Error('resize-sharpness: vite gave no local URL')

/** Screencast frames for `ms`, with their compositor time; `during` runs meanwhile. */
async function record(page, ms, during = async () => {}) {
  const cdp = await page.createCDPSession()
  const frames = []
  cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
    frames.push({ data, at: metadata.timestamp * 1000 })
    try { await cdp.send('Page.screencastFrameAck', { sessionId }) } catch {}
  })
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
  const started = Date.now()
  await during()
  await sleep(Math.max(0, ms - (Date.now() - started)))
  await cdp.send('Page.stopScreencast')
  await cdp.detach()
  if (!frames.length) throw new Error('resize-sharpness: the screencast delivered no frame')
  return frames
}

async function resizeCase(browser, helper, binding, engine, ink) {
  const route = binding === 'gpu' ? GPU_FIXTURE : ROOT_FIXTURE
  const { page, errors, geometry: before } = await openFixture(browser, base, 1, `engine=${engine}&note=${WHOLE_NOTE}&ink=${ink}`, route)
  try {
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
    let changedAt = 0
    const frames = await record(page, 250 + RECORD_MS, async () => {
      await sleep(250)
      changedAt = await page.evaluate((note) => {
        const at = Date.now()
        window.captureFidelityProof.setNote(note)
        return at
      }, FRACTIONAL_NOTE[1])
    })
    await page.waitForFunction(() => window.captureFidelityProof.settled(), { timeout: 10_000 })
    const stores = await page.evaluate(() => window.__resizeStores)
    // In the scene the live form is scaled to its store, so it is measured on
    // the page it lands on.
    await enterScene(page, false)
    const geometry = await measure(page)
    assert.notEqual(geometry.formHeight % 1, 0, `${binding}/${engine}: the form grew from ${before.formHeight} to ${geometry.formHeight} px, a whole height`)
    const clip = clipOf(geometry)
    // The reference is a screencast frame too: a screenshot of the same page
    // differed from its screencast frames in about 8,000 of 41,000 pixels.
    const landed = await record(page, 250)
    const [reference] = await cropFrames(helper, [landed.at(-1).data], clip, { width: 800, height: 600 })
    assert.ok(reference, `${binding}/${engine}: the landed page's frame has another size`)
    const prior = frames.filter((frame) => frame.at < changedAt).at(-1)
    assert.ok(prior, `${binding}/${engine}: no frame was recorded before the resize`)
    const after = [prior, ...frames.filter((frame) => frame.at >= changedAt)]
    const crops = await cropFrames(helper, after.map((frame) => frame.data), clip, { width: 800, height: 600 })
    const kept = after.flatMap((frame, i) => (crops[i] === null ? [] : [{ at: frame.at - changedAt, png: crops[i] }]))
    const [page0] = await score(helper, [reference], geometry, clip, 1, reference)
    const rows = (await score(helper, kept.map((frame) => frame.png), geometry, clip, 1, reference)).map((row, i) => ({ at: Math.round(kept[i].at), ring: row.ring, differing: row.differing }))
    assert.deepEqual(errors, [], `${binding}/${engine} errors: ${errors.join('; ')}`)
    return { pageRing: page0.ring, rows, stores: stores.map((store) => ({ at: store.at - changedAt, size: store.size })) }
  } finally {
    await page.close()
  }
}

const matches = (row, pageRing) => row.differing === 0 && Math.abs(row.ring - pageRing) <= RING_SHARE * pageRing

const browser = await puppeteer.launch({ executablePath: requireChrome(), headless: true, args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...(process.env.CI ? ['--no-sandbox'] : [])] })
const failures = []
let ran = 0
try {
  const helper = await browser.newPage()
  for (const ink of ['none', 'outline']) for (const binding of ['gpu', 'root']) for (const engine of ['native', 'snapdom']) {
    const name = ink === 'none' ? `${binding}/${engine}` : `${binding}/${engine}/${ink}`
    if (!only.test(name)) continue
    ran++
    const { pageRing, rows, stores } = await resizeCase(browser, helper, binding, engine, ink)
    // rows[0] is the last frame before the resize.
    const first = rows.findIndex((row) => row.ring !== rows[0].ring || row.differing !== rows[0].differing)
    const carried = first === -1 ? null : rows[first]
    const shown = first === -1 ? [] : rows.slice(first + 1)
    const carriedRingOff = carried !== null && Math.abs(carried.ring - pageRing) > RING_SHARE * pageRing
    const blurred = shown.filter((row) => !matches(row, pageRing))
    const sharpBeforeSettle = shown.some((row) => row.at < SETTLE_MS && matches(row, pageRing))
    console.log(`${blurred.length || !sharpBeforeSettle || carriedRingOff ? 'FAIL' : 'ok  '} ${name}: page ring ${pageRing}; first changed frame ${carried ? `${carried.at}ms ring ${carried.ring} diff ${carried.differing}` : 'none'}; frames ${rows.map((row) => `${row.at}ms ring ${row.ring} diff ${row.differing}`).join(', ')}; stores ${stores.map((store) => `${store.at}ms ${store.size}`).join(', ') || 'none in the document'}`)
    if (!shown.length) failures.push(`${name}: no frame was recorded after the first one that showed the resize`)
    if (shown.length && !sharpBeforeSettle) failures.push(`${name}: no frame matched the landed page before the settle cut at ${SETTLE_MS} ms`)
    if (carriedRingOff) failures.push(`${name}: the carried frame's ring has ${carried.ring} dark pixels against ${pageRing} on the landed page`)
    if (blurred.length) failures.push(`${name}: ${blurred.length} of ${shown.length} frames after the resize differ from the landed page, the first at ${blurred[0].at} ms`)
  }
} finally {
  await browser.close()
  await server.close()
}
console.log(`[resize-sharpness] ${ran} cases, ${failures.length} failing${failures.length ? `:\n  ${failures.join('\n  ')}` : ''}`)
if (ran === 0) throw new Error('resize-sharpness: no case ran')
process.exitCode = failures.length ? 1 : 0
