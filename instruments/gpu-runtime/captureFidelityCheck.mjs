// Capture fidelity check — the scene's copy of a /gpu Surface must cover the
// pixels the page painted, and a focused field must keep its ring on every
// frame of the handoff into the scene.
//
// The faults, measured 2026-12-04 in headless Chrome 159:
// - A form 111.5 CSS px tall at device scale 1 drew its scene copy over 111.5
//   device rows from a 112-row store, and its ring's top edge smeared across
//   two rows. pixelSnap anchored the corrected footprint at its centre and
//   landed a row off. snapDOM rastered at store / box and stretched the
//   content into the extra half row (decisions.md #22, #44).
// - With the canvas half a pixel down the page, the snap rounded the corner
//   inside the canvas, a row off the page's rounding: a ring of 1,280 dark
//   pixels drew 1,006 in the lab's seam prototype.
// - The copy drawn during the lifting phase matched a ring only through its
//   [data-focus-visible] twin, so a ring written without the twin vanished
//   for one frame of every handoff (decisions.md #63).
// - A form grown to 140.5 px in the scene kept its 140-row store, and the
//   seam prototype's ring read 1,006 dark pixels against 1,280 (#15).
//
// `captureFidelityFixture.tsx` holds the page; `run.mjs` owns the browser.
// Emulated device scale snaps page content to CSS pixels while the capture
// keeps device pixels, so at scale 2 only the ring is compared. True device
// scale 2 was compared pixel for pixel with --force-device-scale-factor=2.

import assert from 'node:assert/strict'
import path from 'node:path'

const here = import.meta.dirname
const fixtureHtml = (file) => `<!doctype html><link rel="icon" href="data:,"><body style="margin:0;background:#fff"><div id="root"></div><script type="module" src="/@fs/${path.join(here, file)}"></script></body>`
// Each page holds the same form; the root page holds it in the root binding.
const FIXTURES = { '/__capture-fidelity.html': 'captureFidelityFixture.tsx', '/__capture-fidelity-root.html': 'captureFidelityRootFixture.tsx' }

/** Serves the fixture page from the lab's Vite server. */
export const captureFidelityFixturePlugin = {
  name: 'gpu-runtime-capture-fidelity',
  configureServer(srv) {
    for (const [route, file] of Object.entries(FIXTURES)) srv.middlewares.use(route, async (req, res, next) => {
      try {
        const html = await srv.transformIndexHtml(req.originalUrl || route, fixtureHtml(file))
        res.setHeader('Content-Type', 'text/html')
        res.end(html)
      } catch (err) {
        next(err)
      }
    })
  },
}

// A note line height that leaves the form a fractional height in device
// pixels: 111.5 px at scale 1 and 111.75 px (223.5 device rows) at scale 2.
export const FRACTIONAL_NOTE = { 1: '18.5px', 2: '18.75px' }
// The same form at a whole 111 px at scale 1.
export const WHOLE_NOTE = '18px'
// The source cuts its store exact 100 ms after the box last moved
// (decisions.md #15). This leaves the paint and upload after it 400 ms.
const SETTLE_WAIT_MS = 500
// A pixel counts as different past this channel delta: well above encoder
// noise, well below a ring edge moving a row (measured deltas 140-255).
export const CHANNEL_DELTA = 40
// The ring may differ by this share of its dark pixels. The measured faults
// cost 21% (a smeared edge) and 100% (a vanished ring) for a frame.
export const RING_SHARE = 0.03
const HANDOFFS = 4
// The canvas half a device pixel down and the box a quarter: the box's corner
// rounds one way on the page and the other inside the canvas. At scale 1
// only: Puppeteer's emulated device scale composites a canvas on whole CSS
// pixels, so at 2x a canvas a quarter pixel down lands a device row off in
// the screenshot. Under a real 2x scale both bindings matched the page ring
// at canvas offsets of 0.25, 0.5 and 0.75 px (headless Chrome, 2026-12-05).
const CANVAS_BETWEEN_PIXELS = '&top=0.25&canvasTop=0.5'
export const GPU_FIXTURE = '/__capture-fidelity.html'
export const ROOT_FIXTURE = '/__capture-fidelity-root.html'
// A box half a pixel off the grid, on a canvas that starts on a pixel and on
// one that starts between pixels. The page snaps the box's top and bottom
// edges separately, so it paints a row fewer than the capture, which lays
// the box out from a whole pixel. That is the same sub-pixel phase that moves
// text runs, so these cases check where the copy lies, not every pixel.
const BOX_HALF_DOWN = '&top=0.5'
const BOX_AND_CANVAS_HALF_DOWN = '&top=0.5&canvasTop=0.5'

export async function openFixture(browser, baseUrl, dpr, query, route = GPU_FIXTURE) {
  const page = await browser.newPage()
  await page.bringToFront()
  await page.setViewport({ width: 800, height: 600, deviceScaleFactor: dpr })
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  await page.goto(`${baseUrl}${route}?${query}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.captureFidelityProof?.ready, { timeout: 20_000 })
  await page.keyboard.press('Tab')
  await page.waitForFunction(() => document.activeElement?.id === 'email', { timeout: 5_000 })
  return { page, errors, geometry: await measure(page) }
}

export function measure(page) {
  return page.evaluate(() => {
    const slot = window.captureFidelityProof.slot().getBoundingClientRect()
    const input = document.getElementById('email').getBoundingClientRect()
    const form = document.getElementById('form').getBoundingClientRect()
    return { slot: { x: slot.x, y: slot.y, w: slot.width, h: slot.height }, input: { x: input.x, y: input.y, w: input.width, h: input.height }, formHeight: form.height }
  })
}

export async function enterScene(page, inScene) {
  await page.evaluate((next) => window.captureFidelityProof.request(next), inScene)
  await page.waitForFunction((want) => window.captureFidelityProof.presentations.at(-1) === want, { timeout: 15_000 }, inScene ? 'scene' : 'page')
  await page.waitForFunction(() => window.captureFidelityProof.settled(), { timeout: 10_000 })
}

/** Ring dark pixels, and pixels that differ from `reference`, in each PNG. */
export async function score(helper, pngs, geometry, clip, dpr, reference) {
  return helper.evaluate(async ({ pngs, geometry, clip, dpr, reference, delta }) => {
    const load = async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = new OffscreenCanvas(image.width, image.height)
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0)
      return ctx.getImageData(0, 0, image.width, image.height)
    }
    const { input } = geometry
    const ring = (img) => {
      let dark = 0
      for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
        const cx = clip.x + (x + 0.5) / dpr, cy = clip.y + (y + 0.5) / dpr
        const out = Math.max(Math.max(input.x - cx, 0, cx - (input.x + input.w)), Math.max(input.y - cy, 0, cy - (input.y + input.h)))
        if (out < 1 || out > 3) continue
        const i = (y * img.width + x) * 4
        if (Math.max(img.data[i], img.data[i + 1], img.data[i + 2]) < 110) dark++
      }
      return dark
    }
    // The whole-device-pixel shift, within one pixel each way, that best
    // lays the image over the reference. Text phase and a resampled edge
    // differ in place; a misplaced copy matches best one row or column off.
    const offsetOf = (img, ref) => {
      let best = null
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        let sum = 0
        for (let y = 2; y < img.height - 2; y++) for (let x = 2; x < img.width - 2; x++) {
          const i = (y * img.width + x) * 4, j = ((y + dy) * img.width + x + dx) * 4
          sum += Math.abs(img.data[j] - ref.data[i]) + Math.abs(img.data[j + 1] - ref.data[i + 1]) + Math.abs(img.data[j + 2] - ref.data[i + 2])
        }
        if (!best || sum < best.sum) best = { dx, dy, sum }
      }
      return [best.dx, best.dy]
    }
    const base = reference === null ? null : await load(reference)
    const rows = []
    for (const png of pngs) {
      const img = await load(png)
      let differing = 0
      if (base) for (let i = 0; i < img.data.length; i += 4) {
        const d = Math.max(Math.abs(img.data[i] - base.data[i]), Math.abs(img.data[i + 1] - base.data[i + 1]), Math.abs(img.data[i + 2] - base.data[i + 2]))
        if (d > delta) differing++
      }
      rows.push({ ring: ring(img), differing, pixels: img.width * img.height, offset: base ? offsetOf(img, base) : null })
    }
    return rows
  }, { pngs, geometry, clip, dpr, reference, delta: CHANNEL_DELTA })
}

export const clipOf = (geometry) => ({ x: Math.floor(geometry.slot.x) - 6, y: Math.floor(geometry.slot.y) - 6, width: Math.ceil(geometry.slot.w) + 12, height: Math.ceil(geometry.slot.h) + 12 })

/**
 * The scene's copy of a fractional-height form, at rest, covers the page's
 * pixels: every pixel at scale 1, the ring at emulated scale 2.
 */
async function checkPlacement(browser, helper, baseUrl, { engine, dpr, offsets = '', name = `${engine} @${dpr}x`, route = undefined, everyPixel = dpr === 1 }) {
  const { page, errors, geometry } = await openFixture(browser, baseUrl, dpr, `engine=${engine}&note=${FRACTIONAL_NOTE[dpr]}${offsets}`, route)
  try {
    assert.notEqual(geometry.formHeight * dpr % 1, 0, `${name}: the form is ${geometry.formHeight} px, a whole number of device rows, so it tests nothing`)
    const clip = clipOf(geometry)
    const pagePng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    await enterScene(page, true)
    const scenePng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    const [onPage, inScene] = await score(helper, [pagePng, scenePng], geometry, clip, dpr, pagePng)
    assert.ok(onPage.ring > 0, `${name}: the page drew no focus ring`)
    assert.ok(Math.abs(inScene.ring - onPage.ring) <= RING_SHARE * onPage.ring, `${name}: the scene's ring has ${inScene.ring} dark pixels against ${onPage.ring} on the page`)
    assert.deepEqual(inScene.offset, [0, 0], `${name}: the scene's copy lies closest to the page shifted by ${inScene.offset} device pixels`)
    if (everyPixel) assert.equal(inScene.differing, 0, `${name}: ${inScene.differing} of ${inScene.pixels} pixels differ between the page and the scene's copy`)
    assert.deepEqual(errors, [], `${name} capture fidelity errors: ${errors.join('; ')}`)
    return { formHeight: geometry.formHeight, pageRing: onPage.ring, sceneRing: inScene.ring, differing: inScene.differing, offset: inScene.offset }
  } finally {
    await page.close()
  }
}

/**
 * A form that grows to a fractional height in the scene covers the page's
 * pixels once still, and the page slot has the form's new size, so content
 * below the slot does not move at landing.
 */
async function checkResizeInScene(browser, helper, baseUrl, engine) {
  const name = `${engine} @1x, resized in the scene`
  const { page, errors, geometry: before } = await openFixture(browser, baseUrl, 1, `engine=${engine}&note=${WHOLE_NOTE}`)
  try {
    assert.equal(before.formHeight % 1, 0, `${name}: the form starts at ${before.formHeight} px, not a whole height`)
    await enterScene(page, true)
    await page.evaluate((note) => window.captureFidelityProof.setNote(note), FRACTIONAL_NOTE[1])
    await page.waitForFunction(() => document.getElementById('form').getBoundingClientRect().height % 1 !== 0, { timeout: 5_000 })
    await new Promise((resolve) => setTimeout(resolve, SETTLE_WAIT_MS))
    await page.waitForFunction(() => window.captureFidelityProof.settled(), { timeout: 10_000 })
    // In the scene the live form is parked off screen, so its field is
    // located from the page. It sits above the note and does not move.
    const geometry = { ...(await measure(page)), input: before.input }
    const clip = clipOf(geometry)
    const scenePng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    await enterScene(page, false)
    const landed = await measure(page)
    const held = ({ slot, input }) => ({ slot, input })
    assert.deepEqual(held(landed), held(geometry), `${name}: the slot or the form moved between the scene and the page`)
    const pagePng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    const [onPage, inScene] = await score(helper, [pagePng, scenePng], geometry, clip, 1, pagePng)
    assert.ok(onPage.ring > 0, `${name}: the page drew no focus ring`)
    assert.ok(Math.abs(inScene.ring - onPage.ring) <= RING_SHARE * onPage.ring, `${name}: the scene's ring has ${inScene.ring} dark pixels against ${onPage.ring} on the page`)
    assert.equal(inScene.differing, 0, `${name}: ${inScene.differing} of ${inScene.pixels} pixels differ between the page and the scene's copy`)
    assert.deepEqual(errors, [], `${name} capture fidelity errors: ${errors.join('; ')}`)
    return { formHeight: geometry.formHeight, pageRing: onPage.ring, sceneRing: inScene.ring, differing: inScene.differing }
  } finally {
    await page.close()
  }
}

/**
 * Each screencast frame cropped to `clip`, as base64 PNG. A frame is the whole
 * viewport; a frame of another size would shift the crop, so it is null.
 */
export function cropFrames(helper, frames, clip, viewport) {
  return helper.evaluate(async ({ frames, clip, viewport }) => {
    const out = []
    for (const data of frames) {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      if (image.width !== viewport.width || image.height !== viewport.height) {
        out.push(null)
        continue
      }
      const canvas = new OffscreenCanvas(clip.width, clip.height)
      canvas.getContext('2d').drawImage(image, -clip.x, -clip.y)
      const blob = await canvas.convertToBlob({ type: 'image/png' })
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let text = ''
      for (const b of bytes) text += String.fromCharCode(b)
      out.push(btoa(text))
    }
    return out
  }, { frames, clip, viewport })
}

/** Ring dark pixels on every compositor frame across four page-to-scene round trips. */
async function recordHandoffs(browser, helper, baseUrl, query) {
  const dpr = 1
  const { page, errors, geometry } = await openFixture(browser, baseUrl, dpr, query)
  try {
    const clip = clipOf(geometry)
    const reference = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    const cdp = await page.createCDPSession()
    const frames = []
    cdp.on('Page.screencastFrame', async ({ data, sessionId }) => {
      frames.push(data)
      try { await cdp.send('Page.screencastFrameAck', { sessionId }) } catch {}
    })
    await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
    // The first frames replay whatever the compositor last held, and once came
    // back shifted by about 25 px. Only frames after the page has been still
    // for a moment are scored.
    await page.waitForFunction(() => new Promise((resolve) => setTimeout(() => resolve(true), 250)))
    const firstScored = frames.length
    for (let i = 0; i < HANDOFFS; i++) {
      await enterScene(page, true)
      await enterScene(page, false)
    }
    await cdp.send('Page.stopScreencast')
    frames.splice(0, firstScored)
    const crops = await cropFrames(helper, frames, clip, { width: 800 * dpr, height: 600 * dpr })
    const [base] = await score(helper, [reference], geometry, clip, dpr, null)
    const rings = (await score(helper, crops.filter((crop) => crop !== null), geometry, clip, dpr, null)).map((row) => row.ring)
    const worst = rings.reduce((most, ring) => Math.max(most, Math.abs(ring - base.ring)), 0)
    assert.deepEqual(errors, [], `capture fidelity handoff errors: ${errors.join('; ')}`)
    return { frames: rings.length, skipped: crops.length - rings.length, reference: base.ring, worst, min: Math.min(...rings) }
  } finally {
    await page.close()
  }
}

/**
 * Placement on both engines at scale 1 and 2, then the handoff ring. The
 * handoff detector must fire on a ring written without its twin, or a pass
 * would only mean the screencast missed the frame.
 */
export async function checkCaptureFidelity(browser, baseUrl) {
  const helper = await browser.newPage()
  try {
    const placement = {}
    for (const engine of ['native', 'snapdom']) {
      for (const [binding, route] of [['', GPU_FIXTURE], ['root ', ROOT_FIXTURE]]) {
        const at = (dpr, offsets, label, everyPixel) => checkPlacement(browser, helper, baseUrl, { engine, dpr, offsets, route, everyPixel, name: `${binding}${engine} @${dpr}x${label}` })
        for (const dpr of [1, 2]) placement[`${binding}${engine}@${dpr}x`] = await at(dpr, '', '')
        placement[`${binding}${engine}@1x, canvas half a pixel down`] = await at(1, CANVAS_BETWEEN_PIXELS, ', canvas half a pixel down')
        placement[`${binding}${engine}@1x, box half a pixel down`] = await at(1, BOX_HALF_DOWN, ', box half a pixel down', false)
        placement[`${binding}${engine}@1x, box and canvas half a pixel down`] = await at(1, BOX_AND_CANVAS_HALF_DOWN, ', box and canvas half a pixel down', false)
      }
      placement[`${engine}@1x, resized in the scene`] = await checkResizeInScene(browser, helper, baseUrl, engine)
      placement[`root ${engine}@1x, inline slot`] = await checkPlacement(browser, helper, baseUrl, { engine, dpr: 1, offsets: '&as=span', route: ROOT_FIXTURE, name: `root ${engine} @1x, inline slot` })
    }
    const handoff = await recordHandoffs(browser, helper, baseUrl, 'note=18.5px')
    assert.ok(handoff.frames >= 2 * HANDOFFS, `the handoff recorded only ${handoff.frames} frames`)
    assert.ok(handoff.worst <= RING_SHARE * handoff.reference, `a handoff frame's ring differs by ${handoff.worst} of ${handoff.reference} dark pixels (min ${handoff.min})`)
    const fault = await recordHandoffs(browser, helper, baseUrl, `note=18.5px&ring=${encodeURIComponent('input:focus-visible')}`)
    assert.ok(fault.worst > RING_SHARE * fault.reference, `the handoff detector missed a ring with no twin: ${JSON.stringify(fault)}`)
    return { placement, handoff, fault }
  } finally {
    await helper.close()
  }
}
