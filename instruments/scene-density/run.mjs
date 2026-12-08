// Scene density — whether Genie and Flight follow a device pixel ratio change
// on their own.
//
// The law: a scene that sizes a Surface's resolution from the display reads
// the ratio through useSurfaceDevicePixelRatio, so a ratio change re-renders
// the scene and its Surfaces re-raster at the new scale. Read at render, the
// scale waits for an unrelated re-render: after a change from 1 to 2, Genie's
// minimized window captures stayed 305 and 465 device px wide, at scale 1,
// and Genie did not re-render (m2, Chrome 159, 2026-12-07).
//
// Chrome's emulated device scale fires neither a resolution media-query
// change nor a resize, so the probe dispatches a resize event on window,
// which the hook also subscribes to. A real display move fires the media
// query instead. The layout stays the same size, so nothing in the scene
// re-renders for layout: widening the window by one px re-rendered Flight's
// card for its own reasons and hid a card that read the ratio at render.
//
// Genie is checked on its window capture canvases, which the library sizes
// from each Surface's resolution. Flight is checked on the density its
// floating card passes as the Surface's resolution (an observation point in
// sourcePatches.mjs), not on the texture, which /gpu keeps inside the GPU.
//
// Environment:
//   SCENE_DENSITY_FAULT=render-read  serve the scenes reading the ratio at
//                                    render; the run passes only if every
//                                    scene then stays at the old scale

import assert from 'node:assert/strict'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { waitForFlightBoardAtRest } from '../flightBoard.mjs'
import { requireChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { sourcePatches } from './sourcePatches.mjs'

const fault = process.env.SCENE_DENSITY_FAULT ?? null
assert(fault === null || fault === 'render-read', `Unknown SCENE_DENSITY_FAULT ${fault}`)
// A scene that follows re-rasters within a few frames; ten seconds leaves room
// for a software renderer without hiding a scene that never follows.
const FOLLOW_TIMEOUT_MS = 10_000
const WIDTH = 1000
const HEIGHT = 700

const server = await createServer({
  root: path.resolve(import.meta.dirname, '../../apps/lab'),
  plugins: [sourcePatchPlugin('scene-density', sourcePatches, () => ({ fault }))],
  logLevel: 'warn',
  server: { host: '127.0.0.1', port: 0 },
})
await server.listen()
const base = server.resolvedUrls.local[0]
const browser = await puppeteer.launch({ executablePath: requireChrome(), headless: true, args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', `--window-size=${WIDTH},${HEIGHT}`, '--hide-scrollbars'] })

// A scene still finishing its flight re-renders on its own and would pick up
// the new ratio even when it reads it at render, so the ratio changes only
// after the scene has been still this long.
const SETTLE_MS = 1500
const settle = page => page.evaluate(ms => new Promise(resolve => setTimeout(resolve, ms)), SETTLE_MS)

async function scene(name, open, read, followed) {
  const page = await browser.newPage()
  // Genie's window captures, as [CSS px, device px] wide: every canvas wider
  // than 300 px but the renderer's, which spans the window.
  await page.evaluateOnNewDocument(() => {
    window.__genieCaptures = () => [...document.querySelectorAll('canvas')]
      .filter(canvas => canvas.clientWidth > 300 && canvas.clientWidth < window.innerWidth)
      .map(canvas => [canvas.clientWidth, canvas.width])
  })
  const cdp = await page.createCDPSession()
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false })
  await page.goto(`${base}?bare&scene=${name}`, { waitUntil: 'load' })
  await open(page)
  const before = await page.evaluate(read)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 2, mobile: false })
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  const follows = await page.waitForFunction(followed, { timeout: FOLLOW_TIMEOUT_MS }, before).then(() => true, () => false)
  const after = await page.evaluate(read)
  await page.close()
  return { name, follows, before, after }
}

let results
try {
  results = [
    await scene('genie', async (page) => {
      await page.waitForFunction(() => document.querySelector('.gen-page')?.getAttribute('data-genie-prewarm') !== 'building' && document.querySelector('.gen-lamp[data-role="minimize"]'), { timeout: 60_000 })
      const win = await page.$eval('.gen-lamp[data-role="minimize"]', lamp => lamp.closest('[data-win]').dataset.win)
      await page.click('.gen-lamp[data-role="minimize"]')
      await page.waitForFunction(w => document.querySelector(`.gen-tile[data-win="${w}"]`)?.dataset.filled === 'true' && window.__genieCaptures().length > 0 && window.__genieCaptures().every(([css, device]) => device === css), { timeout: 30_000 }, win)
      await settle(page)
    }, () => window.__genieCaptures(), (before) => {
      const now = window.__genieCaptures()
      return now.length === before.length && now.every(([css, device]) => device === 2 * css)
    }),
    await scene('flight', async (page) => {
      await page.waitForSelector('[data-col="queue"] .l14-card h3', { timeout: 60_000 })
      await waitForFlightBoardAtRest(page)
      await page.click('[data-col="queue"] .l14-card h3')
      await page.waitForFunction(() => window.__flight?.flight.current?.mode === 'float' && window.__sceneDensity > window.devicePixelRatio, { timeout: 30_000 })
      await settle(page)
    }, () => window.__sceneDensity, (before) => Math.abs(window.__sceneDensity - 2 * before) < 1e-9),
  ]
} finally {
  await browser.close()
  await server.close()
}

for (const result of results) console.log(`${result.follows ? 'follows' : 'stays'} ${result.name}: ${JSON.stringify(result.before)} -> ${JSON.stringify(result.after)}`)
const stale = results.filter(result => !result.follows).map(result => result.name)
if (fault) {
  assert.deepEqual(stale, results.map(result => result.name), `fault ${fault}: every scene must stay at the old scale, and ${results.filter(result => result.follows).map(result => result.name).join(', ')} followed`)
  console.log(`[scene-density] fault ${fault} caught on every scene`)
} else {
  assert.deepEqual(stale, [], `${stale.join(', ')} kept the old scale after the device pixel ratio changed`)
  console.log('[scene-density] every scene followed the device pixel ratio')
}
