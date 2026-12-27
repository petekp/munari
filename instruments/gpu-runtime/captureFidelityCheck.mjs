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
// The fixture and its scoring page use Chrome at the same device scale.
// captureFidelityHandoff.mjs records the handoffs.

import assert from 'node:assert/strict'
import { HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE } from '../captureEngineNames.ts'
import { waitForCanvasCondition, waitForCanvasFrameAfter } from '../gpuSettle.mjs'
import { fixturePagePlugin } from './helpers.mjs'
import { watchPageErrors } from '../pageErrors.mjs'

// Each page holds the same form; the root page holds it in the root binding.
export const captureFidelityFixturePlugin = fixturePagePlugin('gpu-runtime-capture-fidelity', {
  '/__capture-fidelity.html': 'captureFidelityFixture.tsx',
  '/__capture-fidelity-root.html': 'captureFidelityRootFixture.tsx',
  '/__capture-fidelity-capture.html': 'captureFidelityCaptureFixture.tsx',
})

// Both line heights leave half a device row at the bottom of the form.
export const FRACTIONAL_NOTE = { 1: '18.5px', 2: '18.75px' }
// Put the form on whole device rows before it grows.
export const WHOLE_NOTE = '18px'
// The source cuts its store exact 100 ms after the box last moved
// (decisions.md #15). This leaves the paint and upload after it 400 ms.
const SETTLE_WAIT_MS = 500
// A cover or a deliberate shift must visibly change the reference (#124).
// This contrast floor applies only to those controls. Equality counts every byte.
const CONTROL_CONTRAST = 40
// The ring may differ by this share of its dark pixels. The measured faults
// cost 21% (a smeared edge) and 100% (a vanished ring) for a frame.
export const RING_SHARE = 0.03
export const HANDOFFS = 4
export const GPU_FIXTURE = '/__capture-fidelity.html'
export const ROOT_FIXTURE = '/__capture-fidelity-root.html'
export const CAPTURE_FIXTURE = '/__capture-fidelity-capture.html'

export async function openFixture(browser, baseUrl, dpr, query, route = GPU_FIXTURE, options) {
  const page = await browser.newPage()
  await page.bringToFront()
  await page.setViewport({ width: 800, height: 600, deviceScaleFactor: dpr })
  return { page, ...(await loadFixture(page, baseUrl, query, route, options)) }
}

export async function loadFixture(page, baseUrl, query, route, { focus = true } = {}) {
  const errors = watchPageErrors(page)
  await page.goto(`${baseUrl}${route}?${query}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.captureFidelityProof?.ready, { timeout: 20_000 })
  if (focus) {
    await page.keyboard.press('Tab')
    await page.waitForFunction(() => document.activeElement?.id === 'email', { timeout: 5_000 })
  }
  return { errors, geometry: await measure(page) }
}

export function measure(page) {
  return page.evaluate(() => {
    const slot = window.captureFidelityProof.slot().getBoundingClientRect()
    const input = document.getElementById('email').getBoundingClientRect()
    const form = document.getElementById('form').getBoundingClientRect()
    return { slot: { x: slot.x, y: slot.y, w: slot.width, h: slot.height }, input: { x: input.x, y: input.y, w: input.width, h: input.height }, formHeight: form.height }
  })
}

const readFidelityStats = (page) => () => page.evaluate(() => window.captureFidelityProof.stats())

export const waitForFidelityCanvas = (page, label, condition, args) =>
  waitForCanvasCondition(page, readFidelityStats(page), label, condition, { args })

const waitForFidelityFrameAfter = (page, label, request, condition, args) =>
  waitForCanvasFrameAfter(page, readFidelityStats(page), label, request, condition, { args })

export async function enterScene(page, inScene) {
  await waitForFidelityFrameAfter(
    page,
    inScene ? 'Capture fidelity lift' : 'Capture fidelity landing',
    () => page.evaluate((next) => window.captureFidelityProof.request(next), inScene),
    (want) => window.captureFidelityProof.presentations.at(-1) === want,
    [inScene ? 'scene' : 'page'],
  )
  await waitForFidelityCanvas(page, 'Capture fidelity settle', () => window.captureFidelityProof.settled())
}

/** Ring dark pixels, and pixels that differ from `reference`, in each PNG. */
export async function score(helper, pngs, geometry, clip, dpr, reference) {
  return helper.evaluate(async ({ pngs, geometry, clip, dpr, reference, contrast }) => {
    const load = async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      if (image.width !== clip.width * dpr || image.height !== clip.height * dpr) {
        throw Error(`Expected a ${clip.width}×${clip.height} clip at ${dpr}×, got ${image.width}×${image.height} pixels`)
      }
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
    const base = await load(reference)
    const rows = []
    for (const png of pngs) {
      const img = await load(png)
      let differing = 0
      let highContrast = 0
      let maxDelta = 0
      const byRow = new Map()
      const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
      for (let i = 0; i < img.data.length; i += 4) {
        const rgb = Math.max(
          Math.abs(img.data[i] - base.data[i]),
          Math.abs(img.data[i + 1] - base.data[i + 1]),
          Math.abs(img.data[i + 2] - base.data[i + 2]),
        )
        const delta = Math.max(rgb, Math.abs(img.data[i + 3] - base.data[i + 3]))
        if (delta === 0) continue
        differing++
        if (rgb > contrast) highContrast++
        maxDelta = Math.max(maxDelta, delta)
        const x = i / 4 % img.width
        const y = Math.floor(i / 4 / img.width)
        byRow.set(y, (byRow.get(y) ?? 0) + 1)
        box.left = Math.min(box.left, x)
        box.top = Math.min(box.top, y)
        box.right = Math.max(box.right, x)
        box.bottom = Math.max(box.bottom, y)
      }
      const top = [...byRow].sort((p, q) => q[1] - p[1]).slice(0, 8)
      const where = differing
        ? `${img.width}x${img.height} image, differing box ${JSON.stringify(box)}, rows by count ${JSON.stringify(top)}, ${byRow.size} rows, worst delta ${maxDelta}`
        : null
      rows.push({ ring: ring(img), differing, highContrast, maxDelta, where, pixels: img.width * img.height, offset: offsetOf(img, base) })
    }
    return rows
  }, { pngs, geometry, clip, dpr, reference, contrast: CONTROL_CONTRAST })
}

export function clipOf({ slot }, viewport) {
  const x = Math.floor(slot.x) - 6
  const y = Math.floor(slot.y) - 6
  const width = Math.ceil(slot.w) + 12
  const height = Math.ceil(slot.h) + 12
  if (!viewport) return { x, y, width, height }
  // Puppeteer intersects captureBeyondViewport: false clips with the viewport.
  const left = Math.max(0, x)
  const top = Math.max(0, y)
  return {
    x: left, y: top,
    width: Math.min(viewport.width, x + width) - left,
    height: Math.min(viewport.height, y + height) - top,
  }
}

async function checkPlacement(browser, helper, baseUrl, { engine, dpr, offsets, name, route }) {
  const { page, errors, geometry } = await openFixture(browser, baseUrl, dpr, `engine=${engine}&note=${FRACTIONAL_NOTE[dpr]}${offsets}`, route)
  try {
    assert.notEqual(geometry.formHeight * dpr % 1, 0, `${name}: the form is ${geometry.formHeight} px, a whole number of device rows, so it tests nothing`)
    const clip = clipOf(geometry, page.viewport())
    const pagePng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    await enterScene(page, true)
    const engines = await page.evaluate(() => window.captureFidelityProof.engines())
    const expected = engine === 'native' ? HTML_IN_CANVAS_ENGINE : SNAPDOM_ENGINE
    assert.ok(engines.length && engines.every(value => value === expected), `${name}: expected ${expected}, got ${engines}`)
    const scenePng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    const [onPage, inScene] = await score(helper, [pagePng, scenePng], geometry, clip, dpr, pagePng)
    assert.ok(onPage.ring > 0, `${name}: the page drew no focus ring`)
    assert.equal(inScene.ring, onPage.ring, `${name}: the scene's ring has ${inScene.ring} dark pixels against ${onPage.ring} on the page`)
    assert.deepEqual(inScene.offset, [0, 0], `${name}: the scene's copy lies closest to the page shifted by ${inScene.offset} device pixels`)
    assert.equal(inScene.differing, 0, `${name}: ${inScene.differing} of ${inScene.pixels} pixels differ between the page and the scene's copy: ${inScene.where}`)
    assert.deepEqual(errors, [], `${name} capture fidelity errors: ${errors.join('; ')}`)
    return { engine: expected, formHeight: geometry.formHeight, pageRing: onPage.ring, sceneRing: inScene.ring, differing: inScene.differing, maxDelta: inScene.maxDelta, offset: inScene.offset }
  } finally {
    await page.close()
  }
}

/**
 * A form that grows to a fractional height in the scene covers the page's
 * pixels once still, and the page slot has the form's new size, so content
 * below the slot does not move at landing.
 *
 * The form's new height is read as layout, which no transform changes. On the
 * native route the lifted form is scaled to its store, so its bounding box
 * goes from 111.5 to 112 px within 26 to 44 ms of the change and stays there.
 * A wait for a fractional bounding box passed only when its first read came
 * sooner, and timed out in CI run 51503817337 (2026-12-24).
 */
async function checkResizeInScene(browser, helper, baseUrl, engine, dpr) {
  const name = `${engine} @${dpr}x, resized in the scene`
  const { page, errors, geometry: before } = await openFixture(browser, baseUrl, dpr, `engine=${engine}&note=${WHOLE_NOTE}`)
  try {
    assert.equal(before.formHeight * dpr % 1, 0, `${name}: the form starts at ${before.formHeight} px, not a whole height`)
    await enterScene(page, true)
    await waitForFidelityFrameAfter(page, `${name} settle`, async () => {
      const layoutHeight = await page.evaluate((note) => {
        window.captureFidelityProof.setNote(note)
        return Number.parseFloat(getComputedStyle(document.getElementById('form')).height)
      }, FRACTIONAL_NOTE[dpr])
      const grewToFraction = layoutHeight > before.formHeight && layoutHeight * dpr % 1 !== 0
      assert.ok(grewToFraction, `${name}: the form went from ${before.formHeight} to ${layoutHeight} px, not to a taller fractional height`)
      await new Promise((resolve) => setTimeout(resolve, SETTLE_WAIT_MS))
    }, () => window.captureFidelityProof.settled())
    // In the scene the live form is parked off screen, or lifted over the
    // canvas and scaled to its store, so its field is located from the page.
    // It sits above the note and does not move.
    const geometry = { ...(await measure(page)), input: before.input }
    const clip = clipOf(geometry, page.viewport())
    const scenePng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    await enterScene(page, false)
    const landed = await measure(page)
    const held = ({ slot, input }) => ({ slot, input })
    assert.deepEqual(held(landed), held(geometry), `${name}: the slot or the form moved between the scene and the page`)
    const pagePng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    const [onPage, inScene] = await score(helper, [pagePng, scenePng], geometry, clip, dpr, pagePng)
    assert.ok(onPage.ring > 0, `${name}: the page drew no focus ring`)
    assert.equal(inScene.ring, onPage.ring, `${name}: the scene's ring has ${inScene.ring} dark pixels against ${onPage.ring} on the page`)
    assert.equal(inScene.differing, 0, `${name}: ${inScene.differing} of ${inScene.pixels} pixels differ between the page and the scene's copy`)
    assert.deepEqual(errors, [], `${name} capture fidelity errors: ${errors.join('; ')}`)
    return { formHeight: landed.formHeight, pageRing: onPage.ring, sceneRing: inScene.ring, differing: inScene.differing, maxDelta: inScene.maxDelta }
  } finally {
    await page.close()
  }
}

/**
 * The root fixture reports a frame it owes the canvas as pending while the
 * frame is held, as the canvas frame tracker holds one for the GPU, so no
 * wait reads that canvas as settled.
 */
async function checkRootFramePending(browser, baseUrl) {
  const { page, errors } = await openFixture(browser, baseUrl, 1, `engine=native&note=${WHOLE_NOTE}`, ROOT_FIXTURE, { focus: false })
  try {
    await waitForFidelityCanvas(page, 'Root fixture settle', () => window.captureFidelityProof.settled())
    // Past the fixture's 250 ms quiet period, so only the held frame keeps it unsettled.
    const held = await page.evaluate(async () => {
      const proof = window.captureFidelityProof
      proof.holdFrame(true)
      await new Promise((resolve) => setTimeout(resolve, 600))
      const reading = { pending: proof.stats().framePending, settled: proof.settled() }
      proof.holdFrame(false)
      return reading
    })
    assert.deepEqual(held, { pending: true, settled: false }, 'The root fixture read a canvas holding a frame as settled')
    await waitForFidelityCanvas(page, 'Root fixture held frame drawn', () => !window.captureFidelityProof.stats().framePending)
    assert.deepEqual(errors, [], `root frame pending errors: ${errors.join('; ')}`)
    return held
  } finally {
    await page.close()
  }
}

/** Both bindings and engines share the same placement checks at each launch scale. */
export async function checkCaptureFidelity(browserAt, baseUrl) {
  const placement = {}
  for (const dpr of [1, 2]) {
    const browser = await browserAt(dpr, 'form')
    const helper = await browser.newPage()
    try {
      for (const engine of ['native', 'snapdom']) {
        // Keep the same quarter- and half-device-pixel rounding boundaries at both scales.
        const half = 0.5 / dpr
        for (const [binding, route] of [['', GPU_FIXTURE], ['root ', ROOT_FIXTURE]]) {
          const key = `${binding}${engine}@${dpr}x`
          const check = async (label, offsets) => {
            const name = key + label
            placement[name] = await checkPlacement(browser, helper, baseUrl, { engine, dpr, offsets, route, name })
          }
          await check('', '')
          await check(', canvas half a pixel down', `&top=${0.25 / dpr}&canvasTop=${half}`)
          await check(', box half a pixel down', `&top=${half}`)
          await check(', box and canvas half a pixel down', `&top=${half}&canvasTop=${half}`)
          if (route === ROOT_FIXTURE) await check(', inline slot', '&as=span')
        }
        placement[`${engine}@${dpr}x, resized in the scene`] = await checkResizeInScene(browser, helper, baseUrl, engine, dpr)
      }
    } finally {
      await helper.close()
    }
  }
  const rootFramePending = await checkRootFramePending(await browserAt(1), baseUrl)
  return { placement, rootFramePending }
}
