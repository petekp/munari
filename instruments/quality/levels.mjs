// Quality levels probe — what `<SurfaceCanvas quality>` does in the lab:
// the drawing buffer and capture density at each level, a level change at
// runtime, pixel identity of the default level against another build, and
// frame time at each level on two scenes.
//
// Modes (MODE=…):
// - runtime: the material-finishes page (three cards, frameloop "demand") at
//   device scale 2. It loads at high, clicks Medium, then Low, then High in
//   the page's Quality control, and after each click waits for the canvas
//   buffer to reach 1440 × 900 times the level's ratio and every capture's
//   scale to reach that ratio. It fails if the canvas element changes (a
//   remount), if a card's page copy shows again (a return to the page), or
//   if the cards' pixels differ from a fresh load at the same level.
// - pixels: screenshots each page from BASE_URL (another build, such as
//   main) and from LAB_URL with no quality and with quality=high, and
//   requires them to match exactly. "again" reloads BASE_URL, so its row is
//   the run-to-run floor. quality=medium is the control and must differ.
// - frame: wall time per frame, submit to GPU queue completion, at each level, on the glass bench
//   (12 glass-frosted cards over a full-screen backdrop, ?compare=glass) and
//   on the workspace scene (the lab's shared canvas). Each sample is the
//   median of 6 batches of 30 back-to-back frames, each batch awaited to the
//   GPU queue. Rounds interleave the levels, each load in a new context.
//
// Limits: one machine, headless Chrome, the lab dev server. Frame time counts CPU
// encoding and GPU work together; it is not the presented frame rate. The lab canvases set
// dpr={[1, 2]}, which caps high at 2 on a denser screen; at device scale 2 it
// does not bind. Pixel identity covers the pages and states named here.
//
//   LAB_URL=http://127.0.0.1:5179 BASE_URL=http://127.0.0.1:5180 OUT=<dir> MODE=pixels node instruments/quality/levels.mjs

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { decodePng } from './png.mjs'
import { requireChrome } from '../findChrome.mjs'
import { readPageSlots } from '../gpuPage.mjs'

const MODE = process.env.MODE
const LAB_URL = process.env.LAB_URL ?? 'http://127.0.0.1:5179'
const BASE_URL = process.env.BASE_URL
const OUT = process.env.OUT
const ROUNDS = Number(process.env.ROUNDS ?? 3)
const CHROME = requireChrome()
if (!OUT) throw new Error('Set OUT to an output directory')
mkdirSync(OUT, { recursive: true })

const SCALE = 2
const VIEWPORT = { width: 1440, height: 900, deviceScaleFactor: SCALE }
const ARGS = [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']
// The lab's material-finishes and workspace canvases set dpr={[1, 2]}.
const RATIO = { high: 2, medium: 1.5, low: 1 }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const withQuality = (url, quality) => (quality ? url + '&quality=' + quality : url)
const finishesUrl = (origin, quality, bare = true) => withQuality(origin + '/?scene=material-finishes' + (bare ? '&bare' : '') + '&finish=lacquer-crimson&text=unlit&light=point&tilt=none&follow=drag', quality)
const glassUrl = (origin, quality) => withQuality(origin + '/?scene=material-finishes&compare=glass&bare', quality)
const benchUrl = (origin, quality) => withQuality(origin + '/?scene=material-finishes&compare=glass&bare&finish=glass-frosted&count=12', quality)
const workspaceUrl = (origin, quality) => withQuality(origin + '/?scene=workspace&framed', quality)

const launch = () => puppeteer.launch({ executablePath: CHROME, headless: true, defaultViewport: null, protocolTimeout: 180_000, args: ARGS })

async function openPage(context, url) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  // The lab serves one missing resource on every load (docs/quality/measurements.md).
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource: the server responded with a status of 404')) errors.push(message.text())
  })
  await page.setViewport(VIEWPORT)
  await page.goto(url, { waitUntil: 'load' })
  return { page, errors }
}

// The page slots of the three material-finishes cards. The /gpu runtime hides a
// slot while the scene presents its card, and draws the card over it (gpuPage.mjs).
const FINISH_SLOTS = ['.mf-cards', 3]
const slotsSource = readPageSlots.toString()

// Every material-finishes card presents in the scene when its page slot is hidden.
// Runs in the page, so it rebuilds the reader from its source.
const finishesPresented = (source, scope, count) => {
  const slots = new Function('return (' + source + ')')()(scope, count)
  return slots !== null && slots.every((slot) => slot.presenting)
}

function sceneCanvas() {
  return [...document.querySelectorAll('canvas')]
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] ?? null
}

async function stableShot(page, clip) {
  let last = null
  let repeats = 0
  for (let attempt = 0; attempt < 40; attempt++) {
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await sleep(200)
    const options = { type: 'png' }
    if (clip) options.clip = clip
    const shot = Buffer.from(await page.screenshot(options))
    if (last && shot.equals(last)) {
      repeats += 1
      if (repeats >= 2) return shot
    } else repeats = 0
    last = shot
  }
  throw new Error('the page never held still')
}

function difference(a, b) {
  if (a.width !== b.width || a.height !== b.height) return { sizeMismatch: [a.width, a.height, b.width, b.height] }
  let max = 0
  let changed = 0
  for (let index = 0; index < a.data.length; index += 4) {
    const largest = Math.max(Math.abs(a.data[index] - b.data[index]), Math.abs(a.data[index + 1] - b.data[index + 1]), Math.abs(a.data[index + 2] - b.data[index + 2]))
    max = Math.max(max, largest)
    if (largest > 0) changed += 1
  }
  return { max, changed, pixels: a.data.length / 4 }
}

// The three cards' union, in CSS px, from their page slots' boxes: where the scene draws each card.
async function cardsClip(page) {
  return page.evaluate((source, scope, count) => {
    const boxes = new Function('return (' + source + ')')()(scope, count)
    if (boxes === null) throw new Error('no page slots to clip to')
    const left = Math.floor(Math.min(...boxes.map((box) => box.x))) - 24
    const top = Math.floor(Math.min(...boxes.map((box) => box.y))) - 24
    const right = Math.ceil(Math.max(...boxes.map((box) => box.x + box.width))) + 24
    const bottom = Math.ceil(Math.max(...boxes.map((box) => box.y + box.height))) + 24
    return { x: Math.max(0, left), y: Math.max(0, top), width: Math.min(innerWidth, right) - Math.max(0, left), height: Math.min(innerHeight, bottom) - Math.max(0, top) }
  }, slotsSource, ...FINISH_SLOTS)
}

async function readState(page) {
  return page.evaluate((sceneCanvasSource, source, scope, count) => {
    const canvas = new Function('return (' + sceneCanvasSource + ')()')()
    const slots = new Function('return (' + source + ')')()(scope, count)
    if (slots === null) throw new Error('no page slots to read')
    return {
      sameCanvas: canvas === window.__qualityCanvas,
      width: canvas?.width ?? 0,
      height: canvas?.height ?? 0,
      scales: window.__munari.stats().map((stats) => stats.scale),
      copiesHidden: slots.every((slot) => slot.presenting),
    }
  }, sceneCanvas.toString(), slotsSource, ...FINISH_SLOTS)
}

// ── runtime ────────────────────────────────────────────────────────────

async function runtimeMode() {
  const browser = await launch()
  const steps = []
  try {
    const context = await browser.createBrowserContext()
    const { page, errors } = await openPage(context, finishesUrl(LAB_URL, null, false))
    await page.waitForFunction(finishesPresented, { timeout: 60_000 }, slotsSource, ...FINISH_SLOTS)
    await page.evaluate(() => document.fonts.ready)
    await page.evaluate((source) => {
      const canvas = new Function('return (' + source + ')()')()
      window.__qualityCanvas = canvas
      // A resize clears the drawing buffer. The first animation frame after it
      // must draw to the canvas again, or the page paints one empty canvas.
      let frame = 0
      requestAnimationFrame(function tick() { frame += 1; requestAnimationFrame(tick) })
      const context = canvas.getContext('webgpu')
      const getCurrentTexture = context.getCurrentTexture
      let lastDrawFrame = -1
      context.getCurrentTexture = function () { lastDrawFrame = frame; return getCurrentTexture.call(this) }
      window.__qualityResizes = []
      new MutationObserver(() => {
        const resizedAt = frame
        const record = { width: canvas.width, resizedAt, drawnAt: null }
        window.__qualityResizes.push(record)
        const check = () => { if (lastDrawFrame > resizedAt) record.drawnAt = lastDrawFrame; else if (frame - resizedAt < 10) requestAnimationFrame(check) }
        requestAnimationFrame(() => requestAnimationFrame(check))
      }).observe(canvas, { attributes: true, attributeFilter: ['width'] })
    }, sceneCanvas.toString())
    const clip = await cardsClip(page)
    const fresh = new Map()
    for (const level of ['high', 'medium', 'low']) {
      const freshContext = await browser.createBrowserContext()
      try {
        const { page: freshPage } = await openPage(freshContext, finishesUrl(LAB_URL, level, false))
        await freshPage.waitForFunction(finishesPresented, { timeout: 60_000 }, slotsSource, ...FINISH_SLOTS)
        await freshPage.evaluate(() => document.fonts.ready)
        await sleep(1500)
        fresh.set(level, decodePng(await stableShot(freshPage, clip)))
      } finally {
        await freshContext.close()
      }
    }
    for (const level of ['high', 'medium', 'low', 'high']) {
      const clicked = steps.length > 0
      if (clicked) {
        await page.evaluate((label) => {
          const button = [...document.querySelectorAll('[aria-label="Quality"] button')].find((item) => item.textContent === label)
          if (!button) throw new Error('no Quality button ' + label)
          button.click()
        }, level[0].toUpperCase() + level.slice(1))
      }
      const ratio = RATIO[level]
      const started = performance.now()
      await page.waitForFunction((width, height, target, source) => {
        const canvas = new Function('return (' + source + ')()')()
        const scales = window.__munari.stats().map((stats) => stats.scale)
        return canvas?.width === width && canvas?.height === height && scales.length > 0 && scales.every((scale) => Math.abs(scale - target) < 0.01)
      }, { timeout: 15_000 }, Math.round(1440 * ratio), Math.round(900 * ratio), ratio, sceneCanvas.toString()).catch(async (error) => {
        console.log('timed out at ' + level + ': ' + JSON.stringify(await readState(page)))
        throw error
      })
      const settledMs = performance.now() - started
      await sleep(1000)
      const state = await readState(page)
      const pixels = difference(decodePng(await stableShot(page, clip)), fresh.get(level))
      const resizes = await page.evaluate(() => window.__qualityResizes.splice(0))
      const step = { level, ratio, settledMs: Math.round(settledMs), ...state, pixels, resizes }
      steps.push(step)
      console.log(JSON.stringify(step))
      assert.ok(state.sameCanvas, 'the canvas element changed at ' + level)
      assert.ok(state.copiesHidden, 'a card returned to the page at ' + level)
      assert.equal(pixels.changed, 0, 'the cards differ from a fresh load at ' + level)
      if (clicked) assert.ok(resizes.length >= 1, 'no canvas resize was recorded after selecting ' + level)
      for (const resize of resizes) assert.equal(resize.drawnAt, resize.resizedAt + 1, 'the first frame after a resize to ' + resize.width + ' did not draw the canvas')
    }
    assert.deepEqual(errors, [], 'page errors')
    return { chrome: await browser.version(), clip, steps, errors }
  } finally {
    await browser.close()
  }
}

// ── pixels ─────────────────────────────────────────────────────────────

async function pixelsMode() {
  if (!BASE_URL) throw new Error('Set BASE_URL to the build to compare with')
  const pages = [
    { id: 'finishes', url: finishesUrl, ready: finishesPresented },
    { id: 'glass', url: glassUrl, ready: () => (window.__glassPresented?.length ?? 0) >= 8 },
  ]
  const browser = await launch()
  const rows = []
  try {
    for (const entry of pages) {
      const shots = {}
      for (const [id, url] of [['base', entry.url(BASE_URL)], ['again', entry.url(BASE_URL)], ['default', entry.url(LAB_URL)], ['high', entry.url(LAB_URL, 'high')], ['medium', entry.url(LAB_URL, 'medium')]]) {
        const context = await browser.createBrowserContext()
        try {
          const { page, errors } = await openPage(context, url)
          await page.waitForFunction(entry.ready, { timeout: 60_000 }, slotsSource, ...FINISH_SLOTS)
          await page.evaluate(() => document.fonts.ready)
          await sleep(1500)
          const shot = await stableShot(page)
          writeFileSync(join(OUT, entry.id + '-' + id + '.png'), shot)
          shots[id] = decodePng(shot)
          const canvas = await page.evaluate((source) => { const c = new Function('return (' + source + ')()')(); return [c.width, c.height] }, sceneCanvas.toString())
          if (id !== 'base') {
            const row = { page: entry.id, setting: id, canvas, ...difference(shots.base, shots[id]), errors }
            rows.push(row)
            console.log(JSON.stringify(row))
          }
        } finally {
          await context.close()
        }
      }
    }
    // medium is the control: it draws fewer pixels, so the comparison must see it.
    for (const row of rows) {
      if (row.setting === 'medium') assert.ok(row.changed > 0, row.page + ' medium matched the base build, so the comparison cannot see a change')
      else assert.equal(row.changed, 0, row.page + ' ' + row.setting + ' differs from the base build')
    }
    return { chrome: await browser.version(), rows }
  } finally {
    await browser.close()
  }
}

// ── frame ──────────────────────────────────────────────────────────────

async function frameMode() {
  const scenes = [
    {
      id: 'glass-bench',
      url: benchUrl,
      ready: () => (window.__glassPresented?.length ?? 0) >= 12 && '__glassBench' in window,
      bench: () => window.__glassBench(30, 6),
    },
    {
      id: 'workspace',
      url: workspaceUrl,
      ready: () => document.querySelector('[data-munari-surface^="workspace-"]') !== null && window.__r3f?.gl?.backend?.device !== undefined,
      bench: async () => {
        const state = window.__r3f
        const device = state.gl.backend.device
        const results = []
        for (let batch = 0; batch < 6; batch++) {
          await device.queue.onSubmittedWorkDone()
          const start = performance.now()
          for (let frame = 0; frame < 30; frame++) state.advance(performance.now())
          await device.queue.onSubmittedWorkDone()
          results.push((performance.now() - start) / 30)
        }
        return results
      },
    },
  ]
  const levels = ['high', 'medium', 'low']
  const browser = await launch()
  const rows = []
  try {
    for (let round = 0; round < ROUNDS; round++) {
      // Rotate the order each round, so no level always loads first.
      const order = levels.map((_, index) => levels[(index + round) % levels.length])
      for (const scene of scenes) {
        for (const level of order) {
          const context = await browser.createBrowserContext()
          try {
            const { page, errors } = await openPage(context, scene.url(LAB_URL, level))
            await page.waitForFunction(scene.ready, { timeout: 60_000 })
            await sleep(3000)
            const batches = await page.evaluate(scene.bench)
            const canvas = await page.evaluate((source) => { const c = new Function('return (' + source + ')()')(); return [c.width, c.height] }, sceneCanvas.toString())
            const row = { round, scene: scene.id, level, ms: median(batches), batches, canvas, errors }
            rows.push(row)
            console.log(round + ' ' + scene.id + ' ' + level + ' ' + row.ms.toFixed(3) + ' ms  ' + canvas.join('x') + (errors.length ? '  errors=' + errors.length : ''))
          } finally {
            await context.close()
          }
        }
      }
    }
    const summary = []
    for (const scene of scenes) {
      const high = median(rows.filter((row) => row.scene === scene.id && row.level === 'high').map((row) => row.ms))
      for (const level of levels) {
        const values = rows.filter((row) => row.scene === scene.id && row.level === level).map((row) => row.ms)
        summary.push({ scene: scene.id, level, ms: median(values), min: Math.min(...values), max: Math.max(...values), ofHigh: median(values) / high })
      }
    }
    console.table(summary)
    return { chrome: await browser.version(), rows, summary }
  } finally {
    await browser.close()
  }
}

const run = { runtime: runtimeMode, pixels: pixelsMode, frame: frameMode }[MODE]
if (!run) throw new Error('Set MODE to runtime, pixels or frame')
const result = await run()
writeFileSync(join(OUT, MODE + '.json'), JSON.stringify(result, null, 2))
console.log('wrote ' + join(OUT, MODE + '.json'))
