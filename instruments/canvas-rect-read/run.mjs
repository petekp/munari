// canvas-rect-read — what reading a scene canvas's client rect costs once a
// frame, the read `getCanvasViewport` makes.
//
// A lab scene that maps client points into its canvas can take the canvas's
// left and top from R3F's `size`, which updates only on a resize or a
// scroll, or from `getCanvasViewport`, which reads the rect when called. A
// read after the frame's DOM writes forces style and layout. This probe times
// that read in each scene, in an animation frame callback that runs after
// R3F's loop, while the pointer moves over the scene, and then a second read
// with the layout clean. The first read is an upper bound on what a read in a
// frame callback adds: the browser would lay out those writes before painting
// anyway, so only layout done twice is new cost.
//
// Without cross-origin isolation Chrome coarsens performance.now to 100 µs
// with jitter, so a single read reads as 0 or 100 µs; the mean over hundreds
// of frames is still an estimate of the cost, reported with its 95% interval.
//
// Environment: RECT_READ_SCENES=<comma list> picks scenes; CHROME_PATH.
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { findChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const labRoot = path.resolve(here, '..', '..', 'apps', 'lab')
const SCENES = (process.env.RECT_READ_SCENES ?? 'knobs,genie,gallery,candidates,plume,crystal,marble-hand').split(',')
const SETTLE_MS = 4000
const SAMPLE_MS = 5000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function summary(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const mean = sorted.reduce((sum, v) => sum + v, 0) / n
  const sd = Math.sqrt(sorted.reduce((sum, v) => sum + (v - mean) ** 2, 0) / Math.max(1, n - 1))
  const half = 1.96 * sd / Math.sqrt(n)
  const us = (ms) => Math.round(ms * 1000)
  return { n, meanUs: us(mean), ci95Us: [us(mean - half), us(mean + half)], p99Us: us(sorted[Math.min(n - 1, Math.round(0.99 * (n - 1)))]), maxUs: us(sorted[n - 1]) }
}

const chrome = findChrome()
assert.ok(chrome, 'Set CHROME_PATH to an installed Chrome executable')
const server = await createServer({ root: labRoot, server: { host: '127.0.0.1', port: 0 }, logLevel: 'warn' })
await server.listen()
const base = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--window-size=1280,900'],
})
const rows = []
try {
  for (const scene of SCENES) {
    const page = await browser.newPage()
    await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 })
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${base}/?scene=${scene}&bare`, { waitUntil: 'load' })
    await sleep(SETTLE_MS)
    const started = await page.evaluate(() => {
      const canvases = [...document.querySelectorAll('canvas')].filter((c) => c.getBoundingClientRect().width > 0)
      const canvas = canvases.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]
      if (!canvas) return null
      const S = (window.__rectRead = { dirty: [], clean: [], running: true })
      const tick = () => {
        if (!S.running) return
        requestAnimationFrame(tick)
        const t0 = performance.now()
        canvas.getBoundingClientRect()
        const t1 = performance.now()
        canvas.getBoundingClientRect()
        const t2 = performance.now()
        S.dirty.push(t1 - t0)
        S.clean.push(t2 - t1)
      }
      // Registered from a frame callback so it runs after R3F's loop, which
      // R3F registers first on mount.
      requestAnimationFrame(() => requestAnimationFrame(tick))
      return { isolated: crossOriginIsolated, canvas: [canvas.clientWidth, canvas.clientHeight] }
    })
    if (!started) { rows.push({ scene, error: 'no visible canvas' }); await page.close(); continue }
    const end = Date.now() + SAMPLE_MS
    for (let i = 0; Date.now() < end; i++) {
      const angle = i / 12
      await page.mouse.move(640 + Math.cos(angle) * 320, 450 + Math.sin(angle) * 220)
    }
    const { dirty, clean } = await page.evaluate(() => { window.__rectRead.running = false; return window.__rectRead })
    assert.ok(dirty.length > 60, `${scene} ran ${dirty.length} frames in ${SAMPLE_MS} ms`)
    rows.push({ scene, ...started, afterFrame: summary(dirty), clean: summary(clean), errors: errors.length })
    await page.close()
  }
} finally {
  await browser.close()
  await server.close()
}
console.log(JSON.stringify({ browser: await Promise.resolve(chrome), rows }, null, 2))
