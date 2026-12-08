// GPU pad probe — whether a `@petepetrash/munari/gpu` card on the default
// material draws its outer ink as the page shows it, what that costs, and how
// far the picture steps when the plane starts to bend.
//
// The law under test: the default plane's apron covers its padded store, so
// it draws the root's outline and CSS shadow from the capture, flat or bent,
// and the `shadow` prop draws no CSS layers for it. The cast shadow of a bent
// card comes from the box alone (decisions.md #97).
//
// Method: one browser per run, after one page load that warms Vite. GP_PAIRS
// pairs of page loads, one arm whose card paints an outline and outer shadow
// ("ink") and one whose card paints neither ("plain"), alternating which arm
// goes first. Both pass `shadow`. Each page load:
// - screenshots the card's region on the page, asks it into the scene, and
//   records the first-frame latency: from the commit that asks to the
//   presentation change to "scene";
// - screenshots the region at rest, and counts device pixels that differ from
//   the page by more than 2 levels, inside the box and outside it;
// - redraws once per animation frame and reads the renderer's GPU pass time;
// - lifts the plane's middle by GP_BEND CSS px, small enough that the
//   geometry moves no visible amount, screenshots it, and counts the pixels
//   that changed from rest: the step at bend start;
// - bends the plane by GP_SHAPE CSS px, reads the GPU pass time again, then
//   raises the card by GP_LIFT CSS px and screenshots it, so the cast shadow
//   shows;
// - flattens the plane again and counts pixels that differ from rest.
// After each pair it counts the pixels where the two arms' lifted, bent
// images differ farther than FAR_PX from the box: there only the cast shadow
// draws, and it comes from the box in both arms.
// GP_OUT_DIR keeps the first pair's page, rest, bent and lifted images.
//
// Limits: one machine and its GPU; headless Chrome draws to no display; the
// ink arm also captures a larger store, so its first-frame and GPU
// differences include that capture and upload; GPU time is the renderer's
// render passes only, without CPU work.
//
//   STRICT_CAPABILITY=1 npm run probe:gpu-pad
//   GP_PAIRS=4 GP_DPR=2 GP_BEND=0.01 GP_SHAPE=24 GP_LIFT=60 GP_OUT=<file.json> GP_OUT_DIR=<dir>

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const here = import.meta.dirname
const labRoot = path.resolve(here, '../../apps/lab')
const PAIRS = Number(process.env.GP_PAIRS ?? '4')
const DPR = Number(process.env.GP_DPR ?? '2')
const BEND = Number(process.env.GP_BEND ?? '0.01')
const SHAPE = Number(process.env.GP_SHAPE ?? '24')
const LIFT = Number(process.env.GP_LIFT ?? '60')
const OUT_DIR = process.env.GP_OUT_DIR
const strict = process.env.STRICT_CAPABILITY === '1'
// The card's region on the page in CSS px, and its border box inside it.
const REGION = { x: 0, y: 0, width: 540, height: 440 }
const BOX = { left: 120, top: 120, right: 420, bottom: 320 }
// The ink card's outset is 48 CSS px (1.5 × 24 blur + 12 offset), and a 60 px
// lift magnifies the box by about 6 % around its centre: under 10 px a side.
const FAR_PX = 72
// A capture differs from the page by up to one level in 8-bit premultiplied
// storage (decisions.md #97).
const TOLERANCE = 2
const SETTLE_MS = 1500
const REDRAWS = 120
const WARM_REDRAWS = 8

const fixtureHtml = `<!doctype html><link rel="icon" href="data:,"><div id="root"></div><script type="module" src="/@fs/${path.join(here, 'fixture.tsx')}"></script>`
const fixturePlugin = {
  name: 'gpu-pad-fixture',
  configureServer(srv) {
    srv.middlewares.use('/__gpu-pad.html', async (req, res, next) => {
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
const browser = await puppeteer.launch({
  executablePath: requireChrome(),
  headless: true,
  defaultViewport: null,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', `--force-device-scale-factor=${DPR}`, '--window-size=800,700'],
})

/** Device pixels of the region that differ by more than TOLERANCE, inside the box and outside it, with the largest difference in each. */
function differing(page, before, after, margin = 0) {
  return page.evaluate(async (before, after, box, tolerance, margin) => {
    const pixels = async (png) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
      context.drawImage(bitmap, 0, 0)
      return context.getImageData(0, 0, bitmap.width, bitmap.height)
    }
    const [a, b] = [await pixels(before), await pixels(after)]
    const scale = devicePixelRatio
    const counts = { box: 0, boxMax: 0, pad: 0, padMax: 0 }
    for (let y = 0; y < a.height; y++) {
      for (let x = 0; x < a.width; x++) {
        const i = (y * a.width + x) * 4
        const delta = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]))
        const near = (lo, hi, at) => at >= (lo - margin) * scale && at < (hi + margin) * scale
        const inBox = near(box.left, box.right, x) && near(box.top, box.bottom, y)
        const area = inBox ? 'box' : 'pad'
        counts[`${area}Max`] = Math.max(counts[`${area}Max`], delta)
        if (delta > tolerance) counts[area]++
      }
    }
    return counts
  }, before, after, BOX, TOLERANCE, margin)
}

/** Median GPU ms of the renderer's passes over REDRAWS redraws. */
function redrawCost(page) {
  return page.evaluate((redraws, warm) => new Promise((resolve) => {
    const { renderer, redraw } = window.gpuPad
    const samples = []
    let count = 0
    const tick = () => {
      const ms = renderer.lastGpuPassMs?.() ?? null
      if (count > warm && ms !== null && Number.isFinite(ms) && ms > 0) samples.push(ms)
      if (++count > redraws) return resolve(samples)
      redraw()
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }), REDRAWS, WARM_REDRAWS)
}

async function setBend(page, bend, lift = 0) {
  await page.evaluate((bend, lift) => { window.gpuPad.bend = bend; window.gpuPad.lift = lift }, bend, lift)
  await page.waitForFunction((bent) => { window.gpuPad.redraw(); return window.gpuPad.deformed === bent }, { timeout: 10_000, polling: 'raf' }, bend !== 0)
  for (let i = 0; i < 20; i++) await page.evaluate(() => new Promise((resolve) => { window.gpuPad.redraw(); requestAnimationFrame(() => resolve()) }))
  await sleep(300)
}

async function block(ink, keepImages) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`) })
  try {
    await page.goto(`${origin}/__gpu-pad.html?ink=${ink ? 1 : 0}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.gpuPad?.renderer !== null, { timeout: 30_000 })
    const capability = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
    if (!capability && strict) throw new Error('STRICT_CAPABILITY=1 requires drawElementImage')
    await sleep(SETTLE_MS)
    const shot = () => page.screenshot({ encoding: 'base64', clip: REGION, captureBeyondViewport: false })
    const onPage = await shot()
    await page.evaluate(() => window.gpuPad.enter())
    await page.waitForFunction(() => window.gpuPad.shownAt !== null, { timeout: 15_000 })
    const firstFrameMs = await page.evaluate(() => window.gpuPad.shownAt - window.gpuPad.enteredAt)
    await sleep(SETTLE_MS)
    const rest = await shot()
    const atRest = await differing(page, onPage, rest)
    const gpuMs = await redrawCost(page)
    await setBend(page, BEND)
    const bent = await shot()
    const bendStep = await differing(page, rest, bent)
    const bentAgainstPage = await differing(page, onPage, bent)
    await setBend(page, SHAPE)
    const gpuMsBent = await redrawCost(page)
    await setBend(page, SHAPE, LIFT)
    const lifted = await shot()
    await setBend(page, 0)
    const flatAgain = await differing(page, rest, await shot())
    const store = await page.evaluate(() => { const canvas = document.getElementById('card')?.closest('canvas'); return canvas ? [canvas.width, canvas.height] : null })
    if (keepImages && OUT_DIR) {
      mkdirSync(OUT_DIR, { recursive: true })
      for (const [name, png] of Object.entries({ page: onPage, rest, bent, lifted })) writeFileSync(path.join(OUT_DIR, `${ink ? 'ink' : 'plain'}-${name}.png`), Buffer.from(png, 'base64'))
    }
    assert.ok(gpuMs.length >= 30 && gpuMsBent.length >= 30, `only ${gpuMs.length} and ${gpuMsBent.length} GPU samples`)
    assert.deepEqual(errors, [], `page errors: ${errors.join('; ')}`)
    return { ink, capability, firstFrameMs, store, atRest, bendStep, bentAgainstPage, flatAgain, lifted, gpuMs: median(gpuMs), gpuMsBent: median(gpuMsBent), gpuSamples: gpuMs.length }
  } finally {
    await page.close()
  }
}

try {
  // Vite optimizes the fixture's dependencies on the first load and then
  // reloads the page, which would mount the fixture twice in a measured block.
  const warm = await browser.newPage()
  await warm.goto(`${origin}/__gpu-pad.html`, { waitUntil: 'load' })
  await sleep(3000)
  await warm.close()
  const pairs = []
  for (let pair = 0; pair < PAIRS; pair++) {
    const arms = {}
    for (const ink of pair % 2 === 0 ? [true, false] : [false, true]) arms[ink ? 'ink' : 'plain'] = await block(ink, pair === 0)
    const page = await browser.newPage()
    arms.castShadow = await differing(page, arms.ink.lifted, arms.plain.lifted, FAR_PX)
    await page.close()
    delete arms.ink.lifted
    delete arms.plain.lifted
    pairs.push(arms)
  }
  for (const [pair, { ink, plain, castShadow }] of pairs.entries()) {
    // Nothing switches when the plane starts to bend.
    for (const [arm, step] of [['ink', ink.bendStep], ['plain', plain.bendStep]]) {
      assert.equal(step.pad + step.box, 0, `pair ${pair}, ${arm}: bend start changed ${step.box} device px in the box (max ${step.boxMax}) and ${step.pad} outside it (max ${step.padMax})`)
    }
    // Far from the box the lifted, bent arms draw the same cast shadow.
    assert.equal(castShadow.pad, 0, `pair ${pair}: ${castShadow.pad} device px farther than ${FAR_PX} px from the box differ between the arms (max ${castShadow.padMax})`)
    // The pad is drawn: outside its box the card matches the page.
    assert.equal(ink.atRest.pad, 0, `pair ${pair}, ink: ${ink.atRest.pad} device px outside the box differ from the page (max ${ink.atRest.padMax})`)
    assert.equal(plain.atRest.pad, 0, `pair ${pair}, plain: ${plain.atRest.pad} device px outside the box differ from the page (max ${plain.atRest.padMax})`)
    // Flattening the plane again returns the rest picture.
    assert.equal(ink.flatAgain.pad + ink.flatAgain.box, 0, `pair ${pair}, ink: flattened again, ${ink.flatAgain.pad + ink.flatAgain.box} device px differ from rest`)
  }
  const warmPairs = pairs.slice(1)
  const summary = Object.fromEntries(['firstFrameMs', 'gpuMs', 'gpuMsBent'].map((metric) => {
    const differences = warmPairs.map(({ ink, plain }) => ink[metric] - plain[metric])
    return [metric, {
      coldPair: { ink: round(pairs[0].ink[metric]), plain: round(pairs[0].plain[metric]) },
      ink: round(median(warmPairs.map(({ ink }) => ink[metric]))),
      plain: round(median(warmPairs.map(({ plain }) => plain[metric]))),
      medianDifference: round(median(differences)),
      differenceRange: [round(Math.min(...differences)), round(Math.max(...differences))],
    }]
  }))
  summary.store = { ink: pairs[0].ink.store, plain: pairs[0].plain.store }
  summary.pixels = pairs.map(({ ink, plain, castShadow }) => ({ ink: { atRest: ink.atRest, bendStep: ink.bendStep, bentAgainstPage: ink.bentAgainstPage }, plain: { atRest: plain.atRest, bendStep: plain.bendStep }, castShadow }))
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const result = { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain') !== '', chrome: await browser.version(), dpr: DPR, bend: BEND, shape: SHAPE, lift: LIFT, pairs: PAIRS, summary, blocks: pairs }
  if (process.env.GP_OUT) writeFileSync(process.env.GP_OUT, JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ commit: result.commit, dirty: result.dirty, chrome: result.chrome, dpr: DPR, bend: BEND, summary }, null, 2))
} finally {
  await browser.close()
  await server.close()
}
