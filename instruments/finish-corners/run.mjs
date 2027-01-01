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
// A second law: a card's CSS shadow is not card. Its ink also lies inside the
// card's box, outside each arc. A finish leaves it as the page draws it, and a
// card on geometry the page supplies, which draws no shadow around itself,
// draws none there either. The fault (PR #653, 2026-12-31): both masks took
// the capture's alpha for the card's coverage, so the finish lit the shadow
// and the other card kept a dark patch in each corner.
//
// Each case lifts the fixture's card into the scene at device scale 1 and 2
// and reads a screenshot. The lit, unlit and capture cases read the top-left
// and bottom-right arcs. One fails when two channels' coverage differ by more than MAX_SPREAD on any arc
// pixel, or when it finds too few arc pixels to judge. The unlit-text body is
// the control. Limits: one body colour on one ground, and only the two
// corners read; coverage is estimated per pixel, so it does not check the
// arc's shape. The mask runs in the finish's shader after capture, so the
// capture engine does not change the result and the probe has no capability
// skip.
//
// The two shadow cases compare the scene with the page at every pixel that
// lies in the card's box and at least one device pixel outside an arc, at all
// four corners. The page has its shadow for the finish and none for the other
// card. Limits: one shadow, and not the arc's own antialiased pixels, where a
// finish lights the card.
//
//   FINISH_CORNERS_ONLY    regex over case names, such as lit
//   FINISH_CORNERS_FAULT   a deliberate fault the shadow cases must fail on
//                          (faults.mjs; npm run gate:fault -- finish-corners <fault>)
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { servePages } from '../fixturePage.mjs'
import { writeFaultReport } from '../faultReport.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { servedFault } from './faults.mjs'
import { sourcePatches } from './sourcePatches.mjs'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const only = new RegExp(process.env.FINISH_CORNERS_ONLY ?? '.')
const fault = servedFault()
const RADIUS = 16
// One 8-bit level over the smallest channel distance from the ground (green,
// about 130 levels) is 0.008. Lighting drifts a few levels between an arc
// pixel and the reference inside it. 0.06 sits above both and a third of the
// fault's 0.18.
const MAX_SPREAD = 0.06
// Fewer arc pixels than this means the corner did not render or was not
// found, which leaves the case unverified.
const MIN_ARC_PIXELS = 8
// 8-bit levels. Clean, both shadow cases stay within 2 levels of the page. The
// faults are at least 23 levels off under the finish and 67 on the other card
// (Chrome 159 on SwiftShader, m5, 2026-12-31). 7 is the geometric mean of 2
// and 23, over three times from each.
const MAX_SHADOW_ERROR = 7
// The page's own shadow is 65 to 72 levels deep in these corners. A shallower
// one means it did not paint, which would leave a fault nothing to show.
const MIN_SHADOW_DEPTH = 40

const FIXTURE_HTML = `<!doctype html><link rel="icon" href="data:,"><body><div id="root"></div><script type="module" src="/@fs/${path.join(import.meta.dirname, 'fixture.tsx')}"></script></body>`
const fixturePlugin = servePages('finish-corners-fixture', { '/__finish-corners.html': FIXTURE_HTML })

const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 }, plugins: [fixturePlugin, sourcePatchPlugin('finish-corners', sourcePatches, () => ({ fault }))] })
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

// Runs in the page: how far the scene is from the page in the corners outside
// the arcs, and how deep the page's own shadow is there, in 8-bit levels.
async function measureShadow({ bare, shadowed, scene, reference, rect, dpr, radius }) {
  const pixels = async (png) => {
    const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob())
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
    context.drawImage(bitmap, 0, 0)
    return context.getImageData(0, 0, bitmap.width, bitmap.height)
  }
  const [without, withShadow, drawn] = await Promise.all([bare, shadowed, scene].map(pixels))
  const expected = reference === 'shadowed' ? withShadow : without
  const [left, top, right, bottom] = [rect.left, rect.top, rect.right, rect.bottom].map((edge) => edge * dpr)
  const r = radius * dpr
  const apart = (a, b, o) => Math.max(...[0, 1, 2].map((c) => Math.abs(a.data[o + c] - b.data[o + c])))
  const result = { pixels: 0, depth: 0, error: 0, worst: null }
  for (let y = Math.ceil(top); y < Math.floor(bottom); y++) for (let x = Math.ceil(left); x < Math.floor(right); x++) {
    const dx = Math.max(left + r - (x + 0.5), x + 0.5 - (right - r))
    const dy = Math.max(top + r - (y + 0.5), y + 0.5 - (bottom - r))
    const isOutsideArc = dx > 0 && dy > 0 && Math.hypot(dx, dy) >= r + 1
    if (!isOutsideArc) continue
    const o = (y * drawn.width + x) * 4
    const error = apart(drawn, expected, o)
    result.pixels++
    result.depth = Math.max(result.depth, apart(withShadow, without, o))
    if (error > result.error) {
      result.error = error
      result.worst = { x, y, drawn: [...drawn.data.slice(o, o + 3)], page: [...expected.data.slice(o, o + 3)] }
    }
  }
  return result
}

const screenshot = (page) => page.screenshot({ encoding: 'base64' })

/** The page with the card's shadow taken off, then with it put back. */
async function pageShots(page) {
  const shadow = await page.evaluate(() => { const { style } = document.getElementById('card'); const { boxShadow } = style; style.boxShadow = 'none'; return boxShadow })
  const bare = await screenshot(page)
  await page.evaluate((value) => { document.getElementById('card').style.boxShadow = value }, shadow)
  return { bare, shadowed: await screenshot(page) }
}

const judgeArc = ({ arcPixels, worst }) => {
  if (arcPixels < MIN_ARC_PIXELS) return `only ${arcPixels} arc pixels were found, under the ${MIN_ARC_PIXELS} needed`
  return worst.spread > MAX_SPREAD ? `channel coverage differs by ${worst.spread.toFixed(3)}, over the ${MAX_SPREAD} allowed` : null
}
const judgeShadow = ({ depth, error }) => {
  if (depth < MIN_SHADOW_DEPTH) return `the page's own shadow is ${depth} levels deep in the corners, under the ${MIN_SHADOW_DEPTH} needed`
  return error > MAX_SHADOW_ERROR ? `corner shadow is ${error} levels from the page, over the ${MAX_SHADOW_ERROR} allowed` : null
}

const CASES = [
  { body: 'unlit' },
  { body: 'lit' },
  { body: 'capture' },
  { body: 'shadow-finish', reference: 'shadowed' },
  { body: 'shadow-geometry', reference: 'bare' },
]
const cases = []
let adapterSeen = false
for (const dpr of [1, 2]) {
  const browser = await launchChrome({ executablePath: requireChrome(), headless: true, defaultViewport: null, args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--force-device-scale-factor=' + dpr, '--window-size=800,600', '--hide-scrollbars'] })
  try {
    for (const { body, reference } of CASES) {
      const name = `${body} dpr${dpr}`
      if (!only.test(name)) continue
      const page = await browser.newPage()
      await page.goto(new URL('/__finish-corners.html?body=' + body, base).href, { waitUntil: 'load' })
      await page.waitForFunction(() => Array.isArray(window.finishCorners?.presentations), { timeout: 60000 })
      const rect = await page.evaluate(() => { const box = document.getElementById('card').getBoundingClientRect(); return { left: box.left, top: box.top, right: box.right, bottom: box.bottom } })
      if (!adapterSeen) {
        adapterSeen = true
        const adapter = await page.evaluate(async () => { const info = (await navigator.gpu?.requestAdapter())?.info; return info ? `${info.vendor} ${info.architecture}${info.isFallbackAdapter ? ', software' : ''}` : 'none' })
        console.log(`[finish-corners] ${await browser.version()}, WebGPU adapter: ${adapter}`)
      }
      const shots = reference ? await pageShots(page) : null
      await page.evaluate(() => window.finishCorners.request(true))
      await page.waitForFunction(() => window.finishCorners.presentations.at(-1) === 'scene', { timeout: 30000 })
      await page.evaluate(() => new Promise(resolve => { let frames = 30; const tick = () => (--frames ? requestAnimationFrame(tick) : resolve()); requestAnimationFrame(tick) }))
      const scene = await screenshot(page)
      let failure
      let measured
      if (shots) {
        const shadow = await page.evaluate(measureShadow, { ...shots, scene, reference, rect, dpr, radius: RADIUS })
        failure = judgeShadow(shadow)
        measured = `${shadow.pixels} corner px, ${shadow.error} levels from the page at most, where its shadow is ${shadow.depth} deep ${JSON.stringify(shadow.worst)}`
      } else {
        const arcs = await page.evaluate(judgeArcs, { png: scene, rect, dpr, radius: RADIUS })
        failure = judgeArc(arcs)
        measured = `${arcs.arcPixels} arc px, worst channel spread ${arcs.worst.spread.toFixed(3)} ${JSON.stringify(arcs.worst)}`
      }
      cases.push({ label: name, failure })
      console.log(`${failure ? 'FAIL' : 'pass'} ${name}: ${measured}`)
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
await server.close()

writeFaultReport(fault, cases)
const failing = cases.filter(({ failure }) => failure !== null)
console.log(`[finish-corners] ${failing.length} of ${cases.length} cases failing`)
process.exitCode = failing.length || cases.length === 0 ? 1 : 0
