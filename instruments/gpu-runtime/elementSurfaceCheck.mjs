// ElementSurface check — an ElementSurface's copy of a form, drawn over an
// opaque cover that hides the form, must match the page's pixels where the
// page painted the form, and a form in a scroll container the canvas does
// not scroll with must be refused with 'placement-scroll' (decisions.md #124).
//
// The deliberate fault shifts the copy one device pixel right at either scale.
// The cover alone must differ from the page, so a canvas that
// drew nothing cannot pass.

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { waitForCanvasCondition, waitForCanvasFrameAfter } from '../gpuSettle.mjs'
import { FRACTIONAL_NOTE, score } from './captureFidelityCheck.mjs'
import { fixturePagePlugin } from './helpers.mjs'
import { HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE } from '../captureEngineNames.ts'
import { watchPageErrors } from '../pageErrors.mjs'

const ENGINE_NAMES = { native: HTML_IN_CANVAS_ENGINE, snapdom: SNAPDOM_ENGINE }

// ELEMENT_SURFACE_OUT names a directory for each case's page and copy PNGs.
const outDir = process.env.ELEMENT_SURFACE_OUT
export const ELEMENT_SURFACE_FIXTURE = '/__element-surface.html'
export const elementSurfaceFixturePlugin = fixturePagePlugin('gpu-runtime-element-surface', {
  [ELEMENT_SURFACE_FIXTURE]: 'elementSurfaceFixture.tsx',
})

export async function openElementSurface(browser, baseUrl, dpr, query, { beforeLoad } = {}) {
  const page = await browser.newPage()
  await page.bringToFront()
  await page.setViewport({ width: 800, height: 600, deviceScaleFactor: dpr })
  if (beforeLoad) await beforeLoad(page)
  const errors = watchPageErrors(page)
  await page.goto(`${baseUrl}${ELEMENT_SURFACE_FIXTURE}?${query}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.elementSurfaceProof?.ready, { timeout: 20_000 })
  return { page, errors }
}

const readElementSurfaceStats = (page) => () => page.evaluate(() => window.elementSurfaceProof.stats())

export const waitForElementSurface = (page, label, condition, args) =>
  waitForCanvasCondition(page, readElementSurfaceStats(page), label, condition, { args })

export async function formGeometry(page) {
  return page.evaluate(() => {
    const form = document.getElementById('form').getBoundingClientRect()
    const input = document.getElementById('email').getBoundingClientRect()
    return { slot: { x: form.x, y: form.y, w: form.width, h: form.height }, input: { x: input.x, y: input.y, w: input.width, h: input.height } }
  })
}

export const clipAround = ({ slot }) => ({ x: Math.floor(slot.x) - 6, y: Math.floor(slot.y) - 6, width: Math.ceil(slot.w) + 12, height: Math.ceil(slot.h) + 12 })

export async function attachDrawnCopy(page, label) {
  await waitForCanvasFrameAfter(
    page,
    readElementSurfaceStats(page),
    `${label} first draw`,
    () => page.evaluate(() => window.elementSurfaceProof.attach()),
    () => window.elementSurfaceProof.presentations.at(-1) === 'scene',
  )
  await waitForElementSurface(page, `${label} settle`, () => window.elementSurfaceProof.settled())
}

async function checkCopy(browser, helper, baseUrl, { engine, dpr, offsets = '', fault = '' }) {
  const name = `ElementSurface ${engine} @${dpr}x${offsets}${fault ? ` fault=${fault}` : ''}`
  const { page, errors } = await openElementSurface(browser, baseUrl, dpr, `engine=${engine}&note=${FRACTIONAL_NOTE[dpr]}&attach=later${offsets}${fault ? `&fault=${fault}` : ''}`)
  try {
    const geometry = await formGeometry(page)
    const clip = clipAround(geometry)
    const pagePng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    await page.evaluate(() => window.elementSurfaceProof.cover(true))
    const coverPng = await page.screenshot({ encoding: 'base64', clip, captureBeyondViewport: false })
    await attachDrawnCopy(page, name)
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
    assert.ok(cover.highContrast > 0.02 * cover.pixels, `${name}: the cover hides only ${cover.highContrast} of ${cover.pixels} pixels, so a blank canvas would pass`)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    const where = copy.differing > 0 ? `form at ${JSON.stringify(geometry.slot)}, clip ${JSON.stringify(clip)}, ${copy.where}` : null
    return { engine: drewWith, differing: copy.differing, maxDelta: copy.maxDelta, highContrast: copy.highContrast, pixels: copy.pixels, offset: copy.offset, coverDiffering: cover.highContrast, where }
  } finally {
    await page.close()
  }
}

async function checkPlaced(browser, helper, baseUrl, options) {
  const result = await checkCopy(browser, helper, baseUrl, options)
  const name = `ElementSurface ${options.engine} @${options.dpr}x${options.offsets ?? ''}`
  assert.deepEqual(result.offset, [0, 0], `${name}: the copy lies closest to the page shifted by ${result.offset} device pixels`)
  assert.equal(result.differing, 0, `${name}: ${result.differing} of ${result.pixels} pixels differ between the page and the copy: ${result.where}`)
  return result
}

async function checkShiftFault(browser, helper, baseUrl, engine, dpr) {
  const result = await checkCopy(browser, helper, baseUrl, { engine, dpr, fault: 'shift' })
  assert.ok(result.highContrast > 40, `ElementSurface ${engine} @${dpr}x: the shifted copy matched the page`)
  assert.deepEqual(result.offset, [1, 0], `ElementSurface ${engine} @${dpr}x: failed to detect a one-device-pixel shift`)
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
export async function checkElementSurface(browserAt, baseUrl) {
  const results = {}
  const failures = []
  const run = async (label, check) => {
    try {
      results[label] = await check()
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error))
    }
  }
  for (const dpr of [1, 2]) {
    const browser = await browserAt(dpr, 'form')
    const helper = await browser.newPage()
    try {
      for (const engine of ['native', 'snapdom']) {
        await run(`${engine}@${dpr}x`, () => checkPlaced(browser, helper, baseUrl, { engine, dpr }))
        await run(`${engine}@${dpr}x shift fault`, () => checkShiftFault(browser, helper, baseUrl, engine, dpr))
        await run(`${engine}@${dpr}x, box a quarter pixel down`, () => checkPlaced(browser, helper, baseUrl, { engine, dpr, offsets: `&top=${0.25 / dpr}` }))
        if (dpr === 1) await run(`${engine} scroller refusal`, async () => checkScrollRefusal(await browserAt(dpr), baseUrl, engine))
      }
    } finally {
      await helper.close()
    }
  }
  assert.deepEqual(failures, [], `ElementSurface cases failed:\n${failures.join('\n')}`)
  return results
}
