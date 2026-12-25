// Pad mesh probe — what the pad mesh costs, and whether it draws the pad as
// the page shows it.
//
// The law under test: a custom or finish material draws the box alone, so
// where its capture is padded for outer ink, a second mesh draws the pad
// (surfaceSlotMaterial.tsx, decisions.md #97). The probe prices that mesh and
// checks its pixels.
//
// Method: one browser per run. For each material it runs PM_PAIRS pairs of
// page loads, one arm whose card paints an outline and outer shadow ("ink")
// and one whose card paints neither ("plain"), alternating which arm goes
// first, after one page load per material that warms Vite. Each page load:
// - screenshots the card's region on the page, asks it into the scene, and
//   records the first-frame latency: from the commit that asks to the
//   presentation change to "scene";
// - screenshots the region again, and counts device pixels that differ from
//   the page by more than 2 levels, inside the box and outside it;
// - redraws the scene once per animation frame and reads three's GPU time
//   for each redraw (trackTimestamp: the sum of the render passes) and the
//   draw calls of the last.
// Results are medians per arm and the median of the paired differences
// (ink minus plain). The first pair of each material runs before the GPU
// process has compiled that material's pipelines.
//
// The default material is the control: its plane grows over the pad, so its
// arms differ only by the larger capture. PM_SHIFT moves the priced pairs'
// card off the device pixel grid by a fraction of a CSS px. After them, one
// pair per material runs at PM_OFF_GRID_SHIFT for the pixel checks alone: a
// Surface drawn by one material is snapped to the grid whatever its shader
// (decisions.md #44), and unsnapped a custom material's card differed from the
// page on 6,645 device px (2026-12-07). Off the grid the box takes every device
// pixel it covers in part: a finish shades its edge pixels, which the page
// draws half card and half pad.
//
// Limits: one machine and its GPU; headless Chrome draws to no display; the
// ink arm also captures a larger store, so its first-frame and GPU
// differences include that capture and upload as well as the pad mesh; GPU
// time excludes idle time between passes and all CPU work.
//
//   STRICT_CAPABILITY=1 npm run probe:pad-mesh
//   PM_MATERIALS=custom,finish,default PM_PAIRS=6 PM_DPR=2 PM_ENGINE=native PM_SHIFT=0 PM_OFF_GRID_SHIFT=0.25 PM_OUT=<file.json>
//
// It fails when a pad or a custom material's box differs, the count of added draw
// calls is wrong, or the page errors. A finish lights its body, so only its pad
// is compared. No fault is planted. By hand, pad={false} in SurfaceMesh.tsx made
// it fail (2026-12-07).

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { createServer } from 'vite'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const here = import.meta.dirname
const labRoot = path.resolve(here, '../../apps/lab')
const MATERIALS = (process.env.PM_MATERIALS ?? 'custom,finish,default').split(',')
const PAIRS = Number(process.env.PM_PAIRS ?? '6')
const DPR = Number(process.env.PM_DPR ?? '2')
const ENGINE = process.env.PM_ENGINE ?? 'native'
// A fraction of a CSS px that moves the card off the device pixel grid.
const SHIFT = Number(process.env.PM_SHIFT ?? '0')
const OFF_GRID_SHIFT = Number(process.env.PM_OFF_GRID_SHIFT ?? '0.25')
const strict = process.env.STRICT_CAPABILITY === '1'
// The card's region on the page in CSS px, and its border box inside it.
const REGION = { x: 0, y: 0, width: 420, height: 340 }
const BOX = { left: 60, top: 60, right: 360, bottom: 260 }
// A capture differs from the page by up to one level in 8-bit premultiplied
// storage (decisions.md #97).
const TOLERANCE = 2
const SETTLE_MS = 1500
const REDRAWS = 120
const WARM_REDRAWS = 8

const fixtureHtml = `<!doctype html><link rel="icon" href="data:,"><div id="root"></div><script type="module" src="/@fs/${path.join(here, 'fixture.tsx')}"></script>`
const fixturePlugin = {
  name: 'pad-mesh-fixture',
  configureServer(srv) {
    srv.middlewares.use('/__pad-mesh.html', async (req, res, next) => {
      try {
        res.setHeader('Content-Type', 'text/html')
        res.end(await srv.transformIndexHtml(req.originalUrl, fixtureHtml))
      } catch (err) {
        next(err)
      }
    })
  },
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length / 2
  return sorted.length % 2 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2
}
const round = (value) => Math.round(value * 1000) / 1000

const server = await createServer({ configFile: path.join(labRoot, 'vite.config.ts'), root: labRoot, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 }, plugins: [fixturePlugin] })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await launchChrome({
  executablePath: requireChrome(),
  headless: true,
  defaultViewport: null,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', `--force-device-scale-factor=${DPR}`, '--window-size=800,700'],
})

/** Device pixels of the region that differ by more than TOLERANCE, inside the box and outside it. */
function differing(page, before, after, shift) {
  return page.evaluate(async (before, after, box, shift, tolerance) => {
    const pixels = async (png) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
      context.drawImage(bitmap, 0, 0)
      return context.getImageData(0, 0, bitmap.width, bitmap.height)
    }
    const [a, b] = [await pixels(before), await pixels(after)]
    const scale = devicePixelRatio
    const counts = { box: 0, pad: 0, padMax: 0 }
    for (let y = 0; y < a.height; y++) {
      for (let x = 0; x < a.width; x++) {
        const i = (y * a.width + x) * 4
        const delta = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]))
        const inBox = x >= Math.floor((box.left + shift) * scale) && x < Math.ceil((box.right + shift) * scale)
          && y >= Math.floor((box.top + shift) * scale) && y < Math.ceil((box.bottom + shift) * scale)
        if (!inBox) counts.padMax = Math.max(counts.padMax, delta)
        if (delta > tolerance) counts[inBox ? 'box' : 'pad']++
      }
    }
    return counts
  }, before, after, BOX, shift, TOLERANCE)
}

/** GPU ms per redraw and the draw calls of the last redraw. */
function redrawCost(page) {
  return page.evaluate((redraws, warm) => new Promise((resolve) => {
    const { renderer, invalidate } = window.padMesh
    const samples = []
    let resolving = false
    let count = 0
    const tick = () => {
      if (!resolving) {
        resolving = true
        renderer.resolveTimestampsAsync('render').then((ms) => {
          if (count > warm && Number.isFinite(ms) && ms > 0) samples.push(ms)
        }).finally(() => { resolving = false })
      }
      if (++count > redraws) return resolve({ gpuMs: samples, drawCalls: renderer.info.render.drawCalls, gpuTimer: renderer.backend.trackTimestamp === true })
      invalidate()
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }), REDRAWS, WARM_REDRAWS)
}

async function block(material, ink, shift) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`) })
  try {
    await page.goto(`${origin}/__pad-mesh.html?material=${material}&ink=${ink ? 1 : 0}&engine=${ENGINE}&shift=${shift}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.padMesh?.renderer !== null, { timeout: 30_000 })
    const capability = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
    if (!capability && strict) throw new Error('STRICT_CAPABILITY=1 requires drawElementImage')
    await sleep(SETTLE_MS)
    const before = await page.screenshot({ encoding: 'base64', clip: REGION, captureBeyondViewport: false })
    await page.evaluate(() => window.padMesh.enter())
    await page.waitForFunction(() => window.padMesh.shownAt !== null, { timeout: 15_000 })
    const firstFrameMs = await page.evaluate(() => window.padMesh.shownAt - window.padMesh.enteredAt)
    await sleep(SETTLE_MS)
    const after = await page.screenshot({ encoding: 'base64', clip: REGION, captureBeyondViewport: false })
    const pixels = await differing(page, before, after, shift)
    const store = await page.evaluate(() => { const canvas = document.getElementById('card')?.closest('canvas'); return canvas ? [canvas.width, canvas.height] : null })
    const cost = await redrawCost(page)
    assert.ok(cost.gpuTimer, 'three reported no GPU timestamps')
    assert.ok(cost.gpuMs.length >= 30, `only ${cost.gpuMs.length} GPU samples`)
    assert.deepEqual(errors, [], `page errors: ${errors.join('; ')}`)
    return { material, ink, shift, capability, firstFrameMs, store, ...pixels, gpuMs: median(cost.gpuMs), gpuSamples: cost.gpuMs.length, drawCalls: cost.drawCalls }
  } finally {
    await page.close()
  }
}

try {
  // Vite optimizes the fixture's dependencies on the first load and then
  // reloads the page, which would mount the fixture twice in a measured block.
  for (const material of MATERIALS) {
    const warm = await browser.newPage()
    await warm.goto(`${origin}/__pad-mesh.html?material=${material}&engine=${ENGINE}&shift=${SHIFT}`, { waitUntil: 'load' })
    await sleep(3000)
    await warm.close()
  }
  const blocks = []
  for (const material of MATERIALS) {
    for (let pair = 0; pair < PAIRS; pair++) {
      const order = pair % 2 === 0 ? [true, false] : [false, true]
      for (const ink of order) blocks.push({ pair, ...(await block(material, ink, SHIFT)) })
    }
  }
  const offGrid = []
  for (const material of MATERIALS) {
    for (const ink of [true, false]) offGrid.push(await block(material, ink, OFF_GRID_SHIFT))
  }
  const summary = {}
  for (const material of MATERIALS) {
    const pairs = Array.from({ length: PAIRS }, (_, pair) => ({
      ink: blocks.find((b) => b.material === material && b.pair === pair && b.ink),
      plain: blocks.find((b) => b.material === material && b.pair === pair && !b.ink),
    }))
    for (const { ink, plain } of pairs) {
      // The pad is drawn: the ink card's pixels outside its box match the page.
      assert.equal(ink.pad, 0, `${material}, pair ${ink.pair}: ${ink.pad} device px outside the box differ from the page (max ${ink.padMax})`)
      assert.equal(plain.pad, 0, `${material}, pair ${plain.pair}: ${plain.pad} device px outside the box differ from the page`)
      // A custom material draws the masked capture, so its box matches too.
      if (material === 'custom') assert.equal(ink.box + plain.box, 0, `custom, pair ${ink.pair}: ${ink.box} and ${plain.box} device px inside the box differ`)
      const padDraws = material === 'default' ? 0 : 1
      assert.equal(ink.drawCalls - plain.drawCalls, padDraws, `${material}, pair ${ink.pair}: ${ink.drawCalls} draw calls with ink, ${plain.drawCalls} without`)
    }
    const warm = pairs.slice(1)
    summary[material] = Object.fromEntries(['firstFrameMs', 'gpuMs'].map((metric) => {
      const differences = warm.map(({ ink, plain }) => ink[metric] - plain[metric])
      return [metric, {
        coldPair: { ink: round(pairs[0].ink[metric]), plain: round(pairs[0].plain[metric]) },
        ink: round(median(warm.map(({ ink }) => ink[metric]))),
        plain: round(median(warm.map(({ plain }) => plain[metric]))),
        medianDifference: round(median(differences)),
        differenceRange: [round(Math.min(...differences)), round(Math.max(...differences))],
        pairsHigherWithInk: differences.filter((d) => round(d) > 0).length,
      }]
    }))
    summary[material].store = { ink: pairs[0].ink.store, plain: pairs[0].plain.store }
  }
  for (const b of offGrid) {
    const arm = `${b.material}, ${b.ink ? 'ink' : 'plain'}, shift ${b.shift}`
    assert.equal(b.pad, 0, `${arm}: ${b.pad} device px outside the box differ from the page (max ${b.padMax})`)
    if (b.material === 'custom') assert.equal(b.box, 0, `${arm}: ${b.box} device px inside the box differ`)
  }
  summary.offGrid = offGrid.map(({ material, ink, shift, box, pad, padMax }) => ({ material, ink, shift, box, pad, padMax }))
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const result = { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain') !== '', chrome: await browser.version(), dpr: DPR, engine: ENGINE, pairs: PAIRS, summary, blocks, offGrid }
  if (process.env.PM_OUT) writeFileSync(process.env.PM_OUT, JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ commit: result.commit, dirty: result.dirty, chrome: result.chrome, dpr: DPR, engine: ENGINE, summary }, null, 2))
} finally {
  await browser.close()
  await server.close()
}
