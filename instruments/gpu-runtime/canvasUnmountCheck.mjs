// Canvas unmount check — a /gpu Surface declared beside its `SurfaceCanvas`
// must be back on the page in the frame the canvas unmounts.
//
// The fault, measured 2026-12-04: the unmount left the content inside the
// departed canvas's capture root, so every later frame showed a blank card on
// both capture engines. `canvasUnmountFixture.tsx` holds the page; this module
// serves it from the lab server and scores it. `run.mjs` owns the browser.

import assert from 'node:assert/strict'
import path from 'node:path'

const here = import.meta.dirname
const CANVAS_UNMOUNT_HTML = `<!doctype html><link rel="icon" href="data:,"><body style="margin:0;background:#fff"><div id="root"></div><script type="module" src="/@fs/${path.join(here, 'canvasUnmountFixture.tsx')}"></script></body>`

/** Serves the fixture page from the lab's Vite server. */
export const canvasUnmountFixturePlugin = {
  name: 'gpu-runtime-canvas-unmount',
  configureServer(srv) {
    srv.middlewares.use('/__canvas-unmount.html', async (req, res, next) => {
      try {
        const html = await srv.transformIndexHtml(req.originalUrl || '/__canvas-unmount.html', CANVAS_UNMOUNT_HTML)
        res.setHeader('Content-Type', 'text/html')
        res.end(html)
      } catch (err) {
        next(err)
      }
    })
  },
}

const CANVAS_UNMOUNT_FRAMES = 30

/**
 * A Surface declared beside its `SurfaceCanvas` returns to the page in the
 * frame the canvas unmounts, on both capture engines. Every recorded frame
 * must show the card on the page, and the card keeps its ink.
 */
export async function checkCanvasUnmount(browser, baseUrl, dpr) {
  const results = {}
  for (const engine of ['native', 'snapdom']) {
    const page = await browser.newPage()
    await page.setViewport({ width: 800, height: 600, deviceScaleFactor: dpr })
    const errors = []
    page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
    })
    try {
      await page.goto(`${baseUrl}/__canvas-unmount.html?engine=${engine}`, { waitUntil: 'load' })
      await page.waitForFunction(() => window.canvasUnmountProof?.ready, { timeout: 20_000 })
      const pageInk = await cardInk(page)
      await page.evaluate(() => window.canvasUnmountProof.request(true))
      await page.waitForFunction(() => window.canvasUnmountProof.presentations.at(-1) === 'scene', { timeout: 15_000 })
      await page.waitForFunction(() => {
        const s = window.canvasUnmountProof.stats()
        return s.renderCount > 0 && s.workClaims === 0
      }, { timeout: 10_000 })
      const frames = await page.evaluate((count) => new Promise((resolve) => {
        const card = document.getElementById('card')
        const rows = []
        const record = () => {
          rows.push({
            canvases: document.querySelectorAll('canvas').length,
            onPage: Boolean(card?.isConnected) && !card.closest('canvas, .ui-root') && card.checkVisibility({ visibilityProperty: true }),
          })
          if (rows.length < count) requestAnimationFrame(record)
          else resolve(rows)
        }
        window.canvasUnmountProof.removeCanvas()
        record()
      }), CANVAS_UNMOUNT_FRAMES)
      const blank = frames.findIndex((frame) => !frame.onPage)
      assert.equal(blank, -1, `${engine}: the card left the page ${blank} frames after its canvas unmounted: ${JSON.stringify(frames.slice(0, 3))}`)
      const afterInk = await cardInk(page)
      assert.ok(afterInk >= pageInk * 0.9, `${engine}: the card lost its ink after its canvas unmounted (${pageInk} -> ${afterInk})`)
      const presentation = await page.evaluate(() => window.canvasUnmountProof.presentations.at(-1))
      assert.equal(presentation, 'page', `${engine}: presentation stayed ${presentation} after the canvas unmounted`)
      assert.deepEqual(errors, [], `${engine} canvas unmount errors: ${errors.join('; ')}`)
      results[engine] = { frames: frames.length, pageInk, afterInk }
    } finally {
      await page.close()
    }
  }
  return results
}

/** Dark text pixels inside the card's page rect, read from a screenshot. */
async function cardInk(page) {
  const rect = await page.$eval('#card', (el) => {
    const r = (el.closest('[data-gpu-page-slot]') ?? el).getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  })
  const png = await page.screenshot({ encoding: 'base64', clip: rect, captureBeyondViewport: false })
  return page.evaluate(async (data) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const canvas = new OffscreenCanvas(image.width, image.height)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data
    let dark = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2] < 128) dark += 1
    }
    return dark
  }, png)
}
