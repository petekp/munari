// Real lab routes with capture and screen output faults injected by Vite.
// Run with node instruments/surface-frames/run.mjs.
// Glass checks count only canvas draws that held nothing back
// (completeDraw.ts): the colorless fault changes the blit's own state, and a
// held blit draws nothing, so a plain frame count could read `heard` before
// any colorless draw reached the screen. Glass draws on demand, so a wait for
// draws also asks for them.
import assert from 'node:assert/strict'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE } from '../captureEngineNames.ts'
import { requireChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { sourcePatches } from './sourcePatches.mjs'

const lab = path.resolve(import.meta.dirname, '../../apps/lab')
const completeDrawModule = '/@fs' + path.resolve(import.meta.dirname, '../completeDraw.ts')
const chrome = requireChrome()

const probe = sourcePatchPlugin('lab-surface-frame-proof', sourcePatches, () => ({
  completeDrawModule,
  staleGpuControl: process.env.STALE_GPU_CONTROL === '1',
}))

const server = await createServer({ root: lab, plugins: [probe], server: { host: '127.0.0.1', port: 0 } })
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: true,
    args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement'],
  })
  try {
    if (process.env.STALE_GPU === '1') {
      const scene = process.env.STALE_GPU_SCENE
      if (!scene || scene === 'gallery') await staleGpu(browser, base, 'gallery')
      if (!scene || scene === 'glass') await staleGpu(browser, base, 'glass')
    } else {
    await gallery(browser, base)
    await gallery(browser, base, true)
    await galleryNative(browser, base)
    await glass(browser, base, false, false)
    await glass(browser, base, true, false)
    await glass(browser, base, false, true)
    }
  } finally {
    await browser.close()
  }
} finally {
  await server.close()
}

async function pageFor(browser, config) {
  const page = await browser.newPage()
  const errors = []
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(String(error)))
  await page.setViewport({ width: 1024, height: 700 })
  await page.evaluateOnNewDocument(({ scene, fault }) => {
    if (scene === 'glass') {
      window.frameProbe = { glass: { fault, samples: 0, heard: 0, completeDraws: 0, requestDraws: false } }
      return
    }
    const state = { captures: [], pauseOld: false, oldPublished: false, oldPending: false, pendingEdit: null }
    state.old = new Promise(resolve => { state.releaseOld = resolve })
    state.fresh = new Promise(resolve => { state.releaseFresh = resolve })
    window.frameProbe = { gallery: state, acceptStale: fault }
  }, config)
  return { page, errors }
}

async function gallery(browser, base, fault = false) {
  const { page, errors } = await pageFor(browser, { scene: 'gallery', fault })
  try {
    const url = new URL('?scene=gallery&framed&bare&capture=snapdom', base)
    await page.goto(url.href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => window.__munari?.engine)
    assert.equal(await page.evaluate(() => window.__munari.engine()), SNAPDOM_ENGINE)
    await page.waitForFunction(() => window.frameProbe.gallery.captures.some(c => c.item === 'genie'))
    await page.evaluate(() => { window.frameProbe.gallery.pauseOld = true })
    await page.waitForFunction(() => window.frameProbe.gallery.oldPending)
    await page.click('.gallery-pick[aria-label="Knobs"]')
    await page.waitForSelector('.gallery-card[data-gallery-edit="1"][data-item="knobs"]')
    await page.click('.gallery-pick[aria-label="Selection"]')
    await page.waitForSelector('.gallery-card[data-gallery-edit="2"][data-item="selection"]')
    await page.evaluate(() => window.frameProbe.gallery.releaseOld())
    await page.waitForFunction(() => window.frameProbe.gallery.oldPublished && window.frameProbe.gallery.pendingEdit === '2')
    if (fault) {
      await page.waitForFunction(() => {
        const position = document.querySelector('.gallery-scrub').valueAsNumber
        return position > 0 && position < 1
      })
      assert.deepEqual(errors, [])
      console.log('Gallery negative control detected a crossing on the stale read')
      return
    }
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await page.$eval('.gallery-scrub', scrub => scrub.valueAsNumber), 0)
    assert.equal(await page.$eval('.gallery-pick[aria-current="true"]', pick => pick.getAttribute('aria-label')), 'Flight')

    await page.evaluate(() => window.frameProbe.gallery.releaseFresh())
    await page.waitForFunction(() => {
      const { valueAsNumber } = document.querySelector('.gallery-scrub')
      return valueAsNumber > 0 && valueAsNumber < 1
    })
    const paint = await page.evaluate(() => window.frameProbe.gallery.captures.find(c => c.edit === '2'))
    assert.equal(paint.item, 'selection')
    await page.waitForSelector('.gallery-pick[aria-label="Selection"][aria-current="true"]')
    assert.deepEqual(errors, [])
    console.log('Gallery waited for the matching edit after an earlier read completed')
  } finally {
    await page.close()
  }
}

async function galleryNative(browser, base) {
  const { page, errors } = await pageFor(browser, { scene: 'gallery' })
  try {
    await page.goto(new URL('?scene=gallery&framed&bare', base).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => window.__munari?.engine && window.__r3f)
    assert.equal(await page.evaluate(() => window.__munari.engine()), HTML_IN_CANVAS_ENGINE)
    await page.click('.gallery-pick[aria-label="Knobs"]')
    await page.waitForFunction(() => {
      const position = document.querySelector('.gallery-scrub').valueAsNumber
      return position > 0 && position < 1
    })
    await page.waitForSelector('.gallery-pick[aria-label="Knobs"][aria-current="true"]')
    assert.deepEqual(errors, [])
    console.log('Gallery completed a requested crossing with HTML-in-canvas')
  } finally {
    await page.close()
  }
}

async function glass(browser, base, early, snapdom) {
  const { page, errors } = await pageFor(browser, { scene: 'glass', fault: early ? 'early' : 'skip' })
  try {
    const url = new URL('?scene=glass&framed&bare', base)
    if (snapdom) url.searchParams.set('capture', 'snapdom')
    await page.goto(url.href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => window.__munari?.engine)
    const engine = snapdom ? SNAPDOM_ENGINE : HTML_IN_CANVAS_ENGINE
    assert.equal(await page.evaluate(() => window.__munari.engine()), engine)
    await page.waitForFunction(() => window.frameProbe.glass.samples === 2)
    const blocked = await page.evaluate(() => window.frameProbe.glass)
    if (early) {
      assert.equal(blocked.heard, 2)
      console.log('Glass negative control detected presentation from a skipped final draw')
      return
    }
    assert.equal(blocked.heard, 0)
    // The count is read in the task that sets the fault, so the draws waited
    // on below are all colorless ones.
    const colorlessFrom = await page.evaluate(() => {
      const check = window.frameProbe.glass
      check.fault = 'colorless'
      check.requestDraws = true
      window.__r3f.invalidate()
      return check.completeDraws
    })
    await page.waitForFunction(draws => window.frameProbe.glass.completeDraws > draws + 2, {}, colorlessFrom)
    const colorless = await page.evaluate(() => window.frameProbe.glass)
    assert.equal(colorless.heard, 0)
    await page.evaluate(() => {
      window.frameProbe.glass.fault = null
      window.__r3f.invalidate()
    })
    await page.waitForFunction(() => window.frameProbe.glass.heard === 2)
    assert.deepEqual(errors, [])
    console.log(`Glass claimed presentation after the final color draw with ${engine}`)
  } finally {
    await page.close()
  }
}

async function magentaPixels(page) {
  const png = Buffer.from(await page.screenshot()).toString('base64')
  return page.evaluate(async encoded => {
    const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + encoded)).blob())
    const canvas = new OffscreenCanvas(image.width, image.height)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    const { data } = ctx.getImageData(0, 0, image.width, image.height)
    let count = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 140 && data[i + 1] < 90 && data[i + 2] > 125) count++
    }
    return count
  }, png)
}

async function staleGpu(browser, base, scene) {
  const { page, errors } = await pageFor(browser, { scene, fault: null })
  try {
    await page.evaluateOnNewDocument(() => {
      const probe = window.gpuProbe = {
        blocked: 0, release: false, minimumRead: Infinity, freshPaint: false,
        sources: new WeakMap(), primed: new WeakSet(),
      }
      probe.held = source => !!source && !probe.release && !!source.element.querySelector(
        '.gallery-card[data-gallery-edit="1"], [data-glass-root]',
      )
    })
    await page.goto(new URL(`?scene=${scene}&framed&bare&capture=snapdom`, base).href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => window.__munari?.engine)
    assert.equal(await page.evaluate(() => window.__munari.engine()), SNAPDOM_ENGINE)
    if (scene === 'gallery') {
      await page.waitForFunction(() => window.frameProbe.gallery.captures.some(c => c.item === 'genie'))
      await page.evaluate(() => window.frameProbe.gallery.releaseFresh())
      await page.click('.gallery-pick[aria-label="Knobs"]')
      await page.waitForFunction(() => window.gpuProbe.freshPaint)
      assert.equal(await page.$eval('.gallery-scrub', input => input.valueAsNumber), 0)
    } else {
      await page.waitForFunction(() => window.__r3f)
      await page.evaluate(() => {
        window.frameProbe.glass.requestDraws = true
        window.__r3f.invalidate()
      })
      await page.waitForFunction(() => window.gpuProbe.blocked > 0 && window.frameProbe.glass.completeDraws > 3)
      assert.equal(await page.evaluate(() => window.frameProbe.glass.heard), 0)
    }
    const before = await magentaPixels(page)
    if (scene === 'gallery') {
      assert.equal(await page.$eval('.gallery-scrub', input => input.valueAsNumber), 0)
    } else {
      assert.equal(await page.evaluate(() => window.frameProbe.glass.heard), 0)
    }
    await page.evaluate(() => { window.gpuProbe.release = true })
    if (scene === 'gallery') {
      await page.waitForFunction(() => {
        const p = document.querySelector('.gallery-scrub').valueAsNumber
        return window.gpuProbe.pausedCrossing && p === 0.98
      })
      assert(await magentaPixels(page) > before + 100, 'Gallery must draw the new texture during the crossing')
      assert.equal(await page.$eval('.gallery-scrub', input => input.valueAsNumber), 0.98)
      await page.evaluate(() => { window.gpuProbe.finish = true })
      await page.waitForSelector('.gallery-pick[aria-label="Knobs"][aria-current="true"]')
    } else {
      await page.waitForFunction(() => window.frameProbe.glass.heard === 2)
      assert(await magentaPixels(page) > before + 100, 'Glass must draw the new texture onto the screen')
    }
    assert.deepEqual(errors, [])
    console.log(`${scene}: stale upload held the handoff and fresh pixels completed it`)
  } finally {
    await page.close()
  }
}
