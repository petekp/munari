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
import { waitForCanvasCondition, waitForCanvasFrameAfter } from '../gpuSettle.mjs'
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

export async function openElementSurface(browser, baseUrl, dpr, query, { beforeLoad } = {}) {
  const page = await browser.newPage()
  await page.bringToFront()
  await page.setViewport({ width: 800, height: 600, deviceScaleFactor: dpr })
  if (beforeLoad) await beforeLoad(page)
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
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

/** Where `b` differs from `a`: the bounding box in device pixels, the rows with most differing pixels, and the largest channel delta. */
async function diffSummary(helper, a, b) {
  return helper.evaluate(async ({ a, b, delta }) => {
    const decode = async (b64) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0, 0, c.width, c.height)
    }
    const [pa, pb] = await Promise.all([decode(a), decode(b)])
    const rows = new Map()
    const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
    let worst = 0
    for (let i = 0; i < pa.data.length; i += 4) {
      const d = Math.max(Math.abs(pa.data[i] - pb.data[i]), Math.abs(pa.data[i + 1] - pb.data[i + 1]), Math.abs(pa.data[i + 2] - pb.data[i + 2]))
      if (d <= delta) continue
      const p = i / 4
      const x = p % pa.width
      const y = Math.floor(p / pa.width)
      worst = Math.max(worst, d)
      rows.set(y, (rows.get(y) ?? 0) + 1)
      box.left = Math.min(box.left, x)
      box.top = Math.min(box.top, y)
      box.right = Math.max(box.right, x)
      box.bottom = Math.max(box.bottom, y)
    }
    const top = [...rows].sort((p, q) => q[1] - p[1]).slice(0, 8)
    return `${pa.width}x${pa.height} image, differing box ${JSON.stringify(box)}, rows by count ${JSON.stringify(top)}, ${rows.size} rows, worst delta ${worst}`
  }, { a, b, delta: CHANNEL_DELTA })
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
    assert.ok(cover.differing > 0.02 * cover.pixels, `${name}: the cover hides only ${cover.differing} of ${cover.pixels} pixels, so a blank canvas would pass`)
    assert.deepEqual(errors, [], `${name} errors: ${errors.join('; ')}`)
    const where = copy.differing > 0 ? `form at ${JSON.stringify(geometry.slot)}, clip ${JSON.stringify(clip)}, ${await diffSummary(helper, pagePng, copyPng)}` : null
    return { differing: copy.differing, pixels: copy.pixels, offset: copy.offset, everyPixel, coverDiffering: cover.differing, where }
  } finally {
    await page.close()
  }
}

async function checkPlaced(browser, helper, baseUrl, options) {
  const result = await checkCopy(browser, helper, baseUrl, options)
  const name = `ElementSurface ${options.engine} @${options.dpr}x${options.offsets ?? ''}`
  assert.deepEqual(result.offset, [0, 0], `${name}: the copy lies closest to the page shifted by ${result.offset} device pixels`)
  if (result.everyPixel) assert.equal(result.differing, 0, `${name}: ${result.differing} of ${result.pixels} pixels differ between the page and the copy: ${result.where}`)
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
    const failures = []
    const run = async (label, check) => {
      try {
        results[label] = await check()
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error))
      }
    }
    for (const engine of ['native', 'snapdom']) {
      for (const dpr of [1, 2]) await run(`${engine}@${dpr}x`, () => checkPlaced(browser, helper, baseUrl, { engine, dpr }))
      await run(`${engine}@1x, box a quarter pixel down`, () => checkPlaced(browser, helper, baseUrl, { engine, dpr: 1, offsets: '&top=0.25', everyPixel: true }))
      await run(`${engine} shift fault`, () => checkShiftFault(browser, helper, baseUrl, engine))
      await run(`${engine} scroller refusal`, () => checkScrollRefusal(browser, baseUrl, engine))
    }
    assert.deepEqual(failures, [], `ElementSurface cases failed:\n${failures.join('\n')}`)
    return results
  } finally {
    await helper.close()
  }
}