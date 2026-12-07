// Finish corners probe — does a finish's rounded corner blend the way the
// page blends it?
//
// The law: the page composites an antialiased arc in its sRGB encoding, so
// an arc pixel is G + k (E - G) per channel, where G is the page ground, E
// the card's colour just inside the arc and k the pixel's coverage. Solved
// per channel, every channel then gives the same k. A corner mask applied to
// linear colour instead gives each channel its own k, because the encoding
// is not linear: on this green card at half coverage, red reads 0.47 and
// green 0.28.
//
// The fault (Gemini review 3, item 7a, 2026-12-07): the lit-text finish
// body masked linear colour before premultipliedOutput, while the unlit-text
// body masks encoded colour, as applyCornerMask's contract states.
//
// Each case lifts the fixture's card into the scene at device scale 1 and 2
// and reads the top-left and bottom-right arcs from a screenshot. A case
// fails when two channels' coverage differ by more than MAX_SPREAD on any arc
// pixel, or when it finds too few arc pixels to judge. The unlit-text body is
// the control. Limits: one body colour on one ground, and only the two
// corners read; coverage is estimated per pixel, so it does not check the
// arc's shape. The mask runs in the finish's shader after capture, so the
// capture engine does not change the result and the probe has no capability
// skip.
//
//   FINISH_CORNERS_ONLY   regex over case names, such as lit
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const only = new RegExp(process.env.FINISH_CORNERS_ONLY ?? '.')
// One 8-bit level over the smallest channel distance from the ground (green,
// about 130 levels) is 0.008. Lighting drifts a few levels between an arc
// pixel and the reference inside it. 0.06 sits above both and a third of the
// fault's 0.18.
const MAX_SPREAD = 0.06
// Fewer arc pixels than this means the corner did not render or was not
// found, which leaves the case unverified.
const MIN_ARC_PIXELS = 8

const FIXTURE_HTML = `<!doctype html><link rel="icon" href="data:,"><body><div id="root"></div><script type="module" src="/@fs/${path.join(import.meta.dirname, 'fixture.tsx')}"></script></body>`
const fixturePlugin = {
  name: 'finish-corners-fixture',
  configureServer(server) {
    server.middlewares.use('/__finish-corners.html', async (request, response, next) => {
      try {
        response.setHeader('Content-Type', 'text/html')
        response.end(await server.transformIndexHtml(request.originalUrl || '/__finish-corners.html', FIXTURE_HTML))
      } catch (error) {
        next(error)
      }
    })
  },
}

const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 }, plugins: [fixturePlugin] })
await server.listen()
const base = server.resolvedUrls.local[0]

// Runs in the page: decodes the screenshot and judges both arcs.
function judgeArcs({ png, rect, dpr, radius }) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onerror = reject
    image.onload = () => {
      const canvas = new OffscreenCanvas(image.width, image.height)
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0)
      const data = context.getImageData(0, 0, image.width, image.height).data
      const at = (x, y) => { const o = (y * image.width + x) * 4; return [data[o], data[o + 1], data[o + 2]] }
      const ground = [255, 255, 255]
      const r = radius * dpr
      const corners = [
        { x0: Math.floor(rect.left * dpr), y0: Math.floor(rect.top * dpr), step: 1, centre: [rect.left * dpr + r, rect.top * dpr + r] },
        { x0: Math.ceil(rect.right * dpr) - 1, y0: Math.ceil(rect.bottom * dpr) - 1, step: -1, centre: [rect.right * dpr - r, rect.bottom * dpr - r] },
      ]
      let arcPixels = 0
      let worst = { spread: 0 }
      for (const { x0, y0, step, centre } of corners) {
        for (let i = 0; i < r; i++) for (let j = 0; j < r; j++) {
          const x = x0 + step * i, y = y0 + step * j
          const distance = Math.hypot(x + 0.5 - centre[0], y + 0.5 - centre[1])
          if (Math.abs(distance - r) > 1.5) continue
          const inside = Math.round(4 * dpr)
          const reference = at(x + step * inside, y + step * inside)
          const observed = at(x, y)
          const k = observed.map((value, c) => (value - ground[c]) / (reference[c] - ground[c]))
          if (k[0] < 0.2 || k[0] > 0.8) continue
          arcPixels++
          const spread = Math.max(...k) - Math.min(...k)
          if (spread > worst.spread) worst = { spread, x, y, observed, reference, k: k.map(v => +v.toFixed(3)) }
        }
      }
      resolve({ arcPixels, worst })
    }
    image.src = 'data:image/png;base64,' + png
  })
}

const rows = []
for (const dpr of [1, 2]) {
  const browser = await puppeteer.launch({ executablePath: requireChrome(), headless: true, defaultViewport: null, args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--force-device-scale-factor=' + dpr, '--window-size=800,600', '--hide-scrollbars'] })
  try {
    for (const body of ['unlit', 'lit', 'capture']) {
      const name = `${body} dpr${dpr}`
      if (!only.test(name)) continue
      const page = await browser.newPage()
      await page.goto(new URL('/__finish-corners.html?body=' + body, base).href, { waitUntil: 'load' })
      await page.waitForFunction(() => Array.isArray(window.finishCorners?.presentations), { timeout: 60000 })
      const rect = await page.evaluate(() => { const box = document.getElementById('card').getBoundingClientRect(); return { left: box.left, top: box.top, right: box.right, bottom: box.bottom } })
      await page.evaluate(() => window.finishCorners.request(true))
      await page.waitForFunction(() => window.finishCorners.presentations.at(-1) === 'scene', { timeout: 30000 })
      await page.evaluate(() => new Promise(resolve => { let frames = 30; const tick = () => (--frames ? requestAnimationFrame(tick) : resolve()); requestAnimationFrame(tick) }))
      const png = await page.screenshot({ encoding: 'base64' })
      const result = await page.evaluate(judgeArcs, { png, rect, dpr, radius: 16 })
      const failed = result.arcPixels < MIN_ARC_PIXELS || result.worst.spread > MAX_SPREAD
      rows.push({ name, failed })
      console.log(`${failed ? 'FAIL' : 'pass'} ${name}: ${result.arcPixels} arc px, worst channel spread ${result.worst.spread.toFixed(3)} ${JSON.stringify(result.worst)}`)
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
await server.close()

const failing = rows.filter(row => row.failed)
console.log(`[finish-corners] ${failing.length} of ${rows.length} cases failing`)
process.exitCode = failing.length || rows.length === 0 ? 1 : 0
