// ElementSurface check — an ElementSurface's copy of a form, drawn over an
// opaque cover that hides the form, must match the page's pixels where the
// page painted the form, and a form in a scroll container the canvas does
// not scroll with must be refused with 'placement-scroll' (decisions.md #124).
//
// The deliberate fault draws the copy one CSS pixel right of the form; it
// must lie closest to the page shifted by a device pixel and fail the
// pixel count. The cover alone must differ from the page, so a canvas that
// drew nothing cannot pass. Emulated device scale snaps page content to CSS
// pixels while the copy keeps device pixels, so at scale 2 only the copy's
// placement is compared, as in `captureFidelityCheck.mjs`.

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { waitForCanvasCondition } from '../gpuSettle.mjs'
import { CHANNEL_DELTA, FRACTIONAL_NOTE, score } from './captureFidelityCheck.mjs'
import { fixturePagePlugin } from './helpers.mjs'
import { HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE } from '../captureEngineNames.ts'

const ENGINE_NAMES = { native: HTML_IN_CANVAS_ENGINE, snapdom: SNAPDOM_ENGINE }

// ELEMENT_SURFACE_OUT names a directory for each case's page and copy PNGs.
const outDir = process.env.ELEMENT_SURFACE_OUT
export const ELEMENT_SURFACE_FIXTURE = '/__element-surface.html'
export const elementSurfaceFixturePlugin = fixturePagePlugin('gpu-runtime-element-surface', {
  [ELEMENT_SURFACE_FIXTURE]: 'elementSurfaceFixture.tsx',
})

export async function openElementSurface(browser, baseUrl, dpr, query) {
  const page = await browser.newPage()
  await page.bringToFront()
  await page.setViewport({ width: 800, height: 600, deviceScaleFactor: dpr })
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  await page.goto(`${baseUrl}${ELEMENT_SURFACE_FIXTURE}?${query}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.elementSurfaceProof?.ready, { timeout: 20_000 })
  return { page, errors }
}

export const waitForElementSurface = (page, label, condition, args) =>
  waitForCanvasCondition(page, () => page.evaluate(() => window.elementSurfaceProof.stats()), label, condition, { args })

async function formGeometry(page) {
  return page.evaluate(() => {
    const form = document.getElementById('form').getBoundingClientRect()
    const input = document.getElementById('email').getBoundingClientRect()
    return { slot: { x: form.x, y: form.y, w: form.width, h: form.height }, input: { x: input.x, y: input.y, w: input.width, h: input.height } }
  })
}

const clipAround = ({ slot }) => ({ x: Math.floor(slot.x) - 6, y: Math.floor(slot.y) - 6, width: Math.ceil(slot.w) + 12, height: Math.ceil(slot.h) + 12 })

async function drawnCopy(page, label) {
  await waitForElementSurface(page, `${label} first draw`, () => window.elementSurfaceProof.presentations.at(-1) === 'scene')
  await waitForElementSurface(page, `${label} settle`, () => window.elementSurfaceProof.settled())
}

async function checkCopy(browser, helper, baseUrl, { engine, dpr, offsets = '', fault = '', everyPixel = dpr === 1 }) {
  const name = `ElementSurface ${engine} @${dpr}x${offsets}${fault ? ` fault=${fault}` : ''}`
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&note=${FRACTIONAL_NOTE[dpr]}&attach=later${offsets}${fault ? `&fault=${fault}` : ''}`)
  try {
    const geometry = await formGeometry(page)
    const clip = clipAround(geometry)
    const pagePng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    await page.evaluate(() => window.elementSurfaceProof.cover(true))
    const coverPng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    await page.evaluate(() => window.elementSurfaceProof.attach())
    await drawnCopy(page, name)
    assert.deepEqual(await formGeometry(page), geometry, `${name}: the form moved when the ElementSurface attached`)
    const drewWith = await page.evaluate(() => window.elementSurfaceProof.statuses.at(-1)?.engine ?? null)
    assert.equal(drewWith, ENGINE_NAMES[engine], `${name}: the copy was drawn by the ${drewWith} engine`)
    const copyPng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    const [cover, copy] = await score(helper, [coverPng, copyPng], geometry, clip, dpr, pagePng)
    if (outDir) {
      mkdirSync(outDir, { recursive: true })
      const stem = name.replace(/[^a-z0-9@.=-]+/gi, '_')
      for (const [kind, png] of [['page', pagePng], ['copy', copyPng]]) writeFileSync(path.join(outDir, `${stem}-${kind}.png`), Buffer.from(png, 'base64'))
    }
    assert.ok(cover.differing > 0.02 * cover.pixels, `${name}: the cover hides only ${cover.differing} of ${cover.pixels} pixels, so a blank canvas would pass`)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return { differing: copy.differing, pixels: copy.pixels, offset: copy.offset, everyPixel, coverDiffering: cover.differing }
  } finally {
    await page.close()
  }
}

async function checkPlaced(browser, helper, baseUrl, options) {
  const result = await checkCopy(browser, helper, baseUrl, options)
  const name = `ElementSurface ${options.engine} @${options.dpr}x${options.offsets ?? ''}`
  assert.deepEqual(result.offset, [0, 0], `${name}: the copy lies closest to the page shifted by ${result.offset} device pixels`)
  if (result.everyPixel) assert.equal(result.differing, 0, `${name}: ${result.differing} of ${result.pixels} pixels differ between the page and the copy`)
  return result
}

async function checkShiftFault(browser, helper, baseUrl, engine) {
  const result = await checkCopy(browser, helper, baseUrl, { engine, dpr: 1, fault: 'shift' })
  assert.ok(result.differing > CHANNEL_DELTA && result.offset[0] !== 0, `ElementSurface ${engine}: a copy drawn a pixel right of the form passed (${result.differing} pixels differ, offset ${result.offset})`)
  return result
}

async function checkScrollRefusal(browser, baseUrl, engine) {
  const name = `ElementSurface ${engine}, form in its own scroller`
  const { page, errors } = await openElementSurface(browser, baseUrl, 1, `engine=${engine}&scroller=own`)
  try {
    await page.waitForFunction(() => window.elementSurfaceProof.statuses.some((status) => status.reason === 'placement-scroll'), { timeout: 10_000 })
      .catch(async () => {
        const seen = await page.evaluate(() => window.elementSurfaceProof.statuses.map((status) => status.reason ?? status.waitingFor))
        assert.fail(`${name}: no 'placement-scroll' refusal; statuses were ${JSON.stringify(seen)}`)
      })
    const drew = await page.evaluate(() => window.elementSurfaceProof.presentations.includes('scene'))
    assert.equal(drew, false, `${name}: the refused copy was drawn`)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    return { refused: 'placement-scroll' }
  } finally {
    await page.close()
  }
}

/** Placement on both engines at scale 1 and 2, the shift fault, and the scroller refusal. */
export async function checkElementSurface(browser, baseUrl) {
  const helper = await browser.newPage()
  try {
    const results = {}
    for (const engine of ['native', 'snapdom']) {
      for (const dpr of [1, 2]) results[`${engine}@${dpr}x`] = await checkPlaced(browser, helper, baseUrl, { engine, dpr })
      results[`${engine}@1x, box a quarter pixel down`] = await checkPlaced(browser, helper, baseUrl, { engine, dpr: 1, offsets: '&top=0.25', everyPixel: true })
      results[`${engine} shift fault`] = await checkShiftFault(browser, helper, baseUrl, engine)
      results[`${engine} scroller refusal`] = await checkScrollRefusal(browser, baseUrl, engine)
    }
    return results
  } finally {
    await helper.close()
  }
}
