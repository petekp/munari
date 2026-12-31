// edge-light-cost — what `edgeLight()` costs a page: the frame it is on for, and
// the first frame a card shows in the scene.
//
// Four 420 by 236 px cards stand 32 px apart, and the key light circles the
// point where they meet. Every measurement compares the cards with their light
// against the same cards without it, on each renderer.
//
// Frame cost: blocks of 120 drawn frames alternate between the two in one page
// load. Each block reads Chrome's TaskDuration, the main thread's whole time,
// and the GPU time of every render pass (passTimer.mjs). The canvas draws every
// frame in both, so the difference is the light's own work. On a demand canvas
// the light also asks for a frame each time the key moves, and cards without it
// ask for none. A second set of loads keeps two of the cards on the page, where
// the glow of the other two reads the page and stops at them (pageCardCuts.ts).
//
// First frame: each load is a new browser with a new profile. `mount`
// is the time from navigation until all four cards show in the scene, for cards
// that start there. `lift` is the time from the request until they show, for
// cards that waited on the page, and `stall` is the longest gap between two
// animation frames in the 500 ms that follow it.
//
// The page is a production build. The run fails when a load does not show
// the line and the outer glow, or shows either on cards without the light, when a
// block's passes went untimed, or when the page logs an error. FAULT=1 leaves the
// light off throughout, so the run must fail. It stops at the first check, on
// three.js.
// LOADS (3), PAIRS (8) and STARTS (10) set the repeats. Needs a hardware GPU.
//
// Limits: one machine, headless, at a device scale of 2. The files come from
// this machine, so `mount` and `lift` leave out the time to download the light's
// code. macOS may also keep Chrome's compiled shaders from an earlier run, which
// would lower both. The GPU's clock is not recorded. It probably runs slow under
// so light a load, which would raise both sides of the GPU difference. The pass
// timer's own work is in both sides of the main thread's time. The frame
// intervals treat the pairs of one load as independent, so they can be too
// narrow.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build, preview } from 'vite'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { intervalText, mean } from '../meanInterval.mjs'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'
import { installPassTimer } from '../passTimer.mjs'

const LOADS = Number(process.env.LOADS ?? '3')
const PAIRS = Number(process.env.PAIRS ?? '8')
const STARTS = Number(process.env.STARTS ?? '10')
const FAULT = process.env.FAULT === '1'
const FRAMES = 120
const STALL_WINDOW_MS = 500
const RENDERERS = ['three', 'gpu']
// Where to look for the light with the key over the meeting point, and the encoded level that tells it is on:
// the glow on the ground of 11 there, which two cards light to 25 and four to more, and the line on the
// first card's right side, whose face is 27.
const LIT_PLACES = [
  { name: 'the outer glow', clip: { x: 598, y: 428, width: 4, height: 4 }, level: 18 },
  { name: 'the line', clip: { x: 582, y: 385, width: 2, height: 10 }, level: 60 },
]
const LIGHT_TIMEOUT_MS = 5000

const outDir = await mkdtemp(path.join(tmpdir(), 'edge-light-cost-'))
const config = { root: import.meta.dirname, configFile: false, logLevel: 'warn', esbuild: { jsx: 'automatic' } }
await build({ ...config, build: { outDir, emptyOutDir: true, target: 'esnext' } })
const server = await preview({ ...config, build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })
const base = `http://127.0.0.1:${server.httpServer.address().port}/`

const launch = () => launchChrome({
  executablePath: requireChrome(),
  headless: true,
  defaultViewport: null,
  args: [...CAPTURE_CHROME_ARGS, '--ignore-gpu-blocklist', '--force-device-scale-factor=2', '--window-size=1200,860', '--enable-webgpu-developer-features'],
})

async function open(browser, query, instrument) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  if (instrument) await page.evaluateOnNewDocument(instrument)
  await page.goto(`${base}?${new URLSearchParams(query)}`)
  return { page, errors }
}

const waitFor = (page, check) => page.waitForFunction(check, { timeout: 30_000 })
const drawFrames = (page, count) => page.evaluate((count) => new Promise((resolve) => {
  const until = window.passTimer.frames + count
  const check = () => (window.passTimer.frames >= until ? resolve() : requestAnimationFrame(check))
  requestAnimationFrame(check)
}), count)

/** The mean encoded level of a part of the page. */
async function brightness(page, clip) {
  const png = await page.screenshot({ clip, captureBeyondViewport: false, encoding: 'base64' })
  return page.evaluate(async (png) => {
    const image = new Image()
    image.src = `data:image/png;base64,${png}`
    await image.decode()
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
    context.drawImage(image, 0, 0)
    const { data } = context.getImageData(0, 0, image.width, image.height)
    let sum = 0
    for (let i = 0; i < data.length; i += 4) sum += (data[i] + data[i + 1] + data[i + 2]) / 3
    return sum / (data.length / 4)
  }, png)
}

/** Fails unless every part of the light shows, or none does. */
async function requireLight(page, label, isLit) {
  const deadline = Date.now() + LIGHT_TIMEOUT_MS
  for (const { name, clip, level } of LIT_PLACES) {
    let seen = await brightness(page, clip)
    while (seen >= level !== isLit && Date.now() < deadline) seen = await brightness(page, clip)
    assert.ok(seen >= level === isLit, `${label}: ${name} reads ${seen.toFixed(1)}. ${level} or more means the light is on, and it should be ${isLit ? 'on' : 'off'}`)
  }
}

async function setLight(page, isLit) {
  await page.evaluate((on) => window.edgeLightCost.light(on), isLit && !FAULT)
  await drawFrames(page, 40)
}

async function measureBlock(page, cdp, isLit) {
  await setLight(page, isLit)
  const taskSeconds = async () => (await cdp.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'TaskDuration').value
  const settled = async () => {
    await waitFor(page, () => window.passTimer.pending < 4)
    return page.evaluate(() => ({ ...window.passTimer }))
  }
  const [gpuBefore, taskBefore] = [await settled(), await taskSeconds()]
  await drawFrames(page, FRAMES)
  const [taskAfter, gpuAfter] = [await taskSeconds(), await settled()]
  const untimed = gpuAfter.untimed - gpuBefore.untimed
  assert.ok(gpuAfter.timed && untimed === 0, `${untimed} render passes went untimed`)
  const frames = gpuAfter.frames - gpuBefore.frames
  assert.ok(gpuAfter.passMs > gpuBefore.passMs, 'the GPU timer read no time')
  return { taskMs: (taskAfter - taskBefore) * 1000 / frames, gpuMs: (gpuAfter.passMs - gpuBefore.passMs) / frames }
}

async function frameCost(renderer, stay) {
  const lit = []
  const plain = []
  for (let load = 0; load < LOADS; load++) {
    const browser = await launch()
    try {
      const { page, errors } = await open(browser, { renderer, stay }, installPassTimer)
      await waitFor(page, () => window.edgeLightCost?.allInScene())
      const cdp = await page.createCDPSession()
      await cdp.send('Performance.enable')
      await setLight(page, false)
      await requireLight(page, renderer, false)
      await setLight(page, true)
      await requireLight(page, renderer, true)
      await page.evaluate(() => window.edgeLightCost.circle(true))
      for (let pair = 0; pair < PAIRS; pair++) {
        for (const block of pair % 2 === 0 ? [lit, plain] : [plain, lit]) block.push(await measureBlock(page, cdp, block === lit))
      }
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  }
  return { lit, plain }
}

async function firstFrame(renderer, isLit, start) {
  const browser = await launch()
  try {
    const { page, errors } = await open(browser, { renderer, start, lit: isLit && !FAULT ? '1' : '0' })
    let result
    if (start === 'scene') {
      await waitFor(page, () => window.edgeLightCost?.allInScene())
      result = { showsMs: await page.evaluate(() => window.edgeLightCost.lastPresentedAt()), stallMs: 0 }
    } else {
      await waitFor(page, () => window.edgeLightCost?.canvasReady())
      result = await page.evaluate((windowMs) => new Promise((resolve) => {
        const { lift, allInScene, lastPresentedAt } = window.edgeLightCost
        let previous = performance.now()
        let stallMs = 0
        const requestedAt = previous
        const step = () => {
          const now = performance.now()
          stallMs = Math.max(stallMs, now - previous)
          previous = now
          if (allInScene() && now - requestedAt >= windowMs) resolve({ showsMs: lastPresentedAt() - requestedAt, stallMs })
          else requestAnimationFrame(step)
        }
        lift()
        requestAnimationFrame(step)
      }), STALL_WINDOW_MS)
    }
    await requireLight(page, `${renderer} ${start}`, isLit)
    assert.deepEqual(errors, [])
    return result
  } finally {
    await browser.close()
  }
}

const report = (label, lit, plain, unit) => {
  console.log(`  ${label}`)
  console.log(`    with the light:    ${intervalText(lit)} ${unit}`)
  console.log(`    without it:        ${intervalText(plain)} ${unit}`)
  console.log(`    the light adds:    ${intervalText(lit.map((value, index) => value - plain[index]))} ${unit}`)
}

try {
  for (const renderer of RENDERERS) {
    for (const stay of [0, 2]) {
      const { lit, plain } = await frameCost(renderer, stay)
      console.log(`${renderer}: a frame of ${stay ? 'two cards beside two on the page' : 'four cards'}, ${lit.length} pairs of ${FRAMES} frames`)
      report('main thread', lit.map((block) => block.taskMs), plain.map((block) => block.taskMs), 'ms')
      report('GPU render passes', lit.map((block) => block.gpuMs), plain.map((block) => block.gpuMs), 'ms')
    }
    for (const start of ['scene', 'page']) {
      const starts = { lit: [], plain: [] }
      for (let load = 0; load < STARTS; load++) {
        for (const side of load % 2 === 0 ? ['lit', 'plain'] : ['plain', 'lit']) starts[side].push(await firstFrame(renderer, side === 'lit', start))
      }
      console.log(`${renderer}: first frame, ${STARTS} pairs of new browsers`)
      report(start === 'scene' ? 'mount' : 'lift', starts.lit.map((s) => s.showsMs), starts.plain.map((s) => s.showsMs), 'ms')
      if (start === 'page') report('stall', starts.lit.map((s) => s.stallMs), starts.plain.map((s) => s.stallMs), 'ms')
      console.log(`    slowest with the light: ${Math.max(...starts.lit.map((s) => s.showsMs)).toFixed(0)} ms, mean without ${mean(starts.plain.map((s) => s.showsMs)).toFixed(0)} ms`)
    }
  }
} finally {
  await server.close()
  await rm(outDir, { recursive: true, force: true })
}
