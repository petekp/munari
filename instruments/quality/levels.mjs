// Quality levels probe — what `<SurfaceCanvas quality>` does on the lab's workspace
// scene, the only lab canvas that takes the level. The /gpu runtime's
// SurfaceCanvas has no `quality` prop, and no lab page offers a Quality
// control, so this probe sets a level only through the page's `quality` URL
// parameter, one load per level.
//
// Measures wall time per frame, submit to GPU queue completion, at each level
// on the workspace scene (MODE=frame). Each sample is the median of 6 batches
// of 30 back-to-back frames, each batch awaited to the GPU queue. Rounds
// interleave the levels, each load in a new context. The row also records
// the canvas size, which shows the level reached the renderer.
//
// Pixel identity is not measured: the workspace page did not hold still for
// 40 screenshot attempts on m2 (2026-12-01), and no other lab page takes the
// level. A row whose canvas width misses the level's ratio throws, so a page
// that ignores `quality` fails the probe.
//
// MODE=box sets the canvas's parent to a fractional size and checks that the
// canvas box covers whole canvas pixels at each level's ratio, without
// leaving its parent; see boxMode.
//
// Limits: one machine, headless Chrome, the lab dev server. Frame time counts CPU
// encoding and GPU work together; it is not the presented frame rate. The
// workspace canvas sets dpr={[1, 2]}, which caps high at 2 on a denser screen;
// at device scale 2 it does not bind. A level change at runtime is not
// measured: nothing in the lab changes the level after load.
//
//   LAB_URL=http://127.0.0.1:5179 OUT=<dir> MODE=frame node instruments/quality/levels.mjs
//
// Start the lab first, with npm run dev -w @munari/lab -- --port 5179 --strictPort.
// ROUNDS sets the frame rounds (default 3).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'

const MODE = process.env.MODE
const LAB_URL = process.env.LAB_URL ?? 'http://127.0.0.1:5179'
const OUT = process.env.OUT
const ROUNDS = Number(process.env.ROUNDS ?? 3)
const CHROME = requireChrome()
if (!OUT) throw new Error('Set OUT to an output directory')
mkdirSync(OUT, { recursive: true })

const SCALE = 2
const VIEWPORT = { width: 1440, height: 900, deviceScaleFactor: SCALE }
const ARGS = [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']
// The workspace canvas sets dpr={[1, 2]}: the level's share of the device scale, between 1 and 2.
const RATIO = { high: 2, medium: 1.5, low: 1 }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const withQuality = (url, quality) => (quality ? url + '&quality=' + quality : url)
const workspaceUrl = (origin, quality) => withQuality(origin + '/?scene=workspace&framed', quality)
const workspaceReady = () => document.querySelector('[data-munari-surface^="workspace-"]') !== null && window.__r3f?.gl?.backend?.device !== undefined

const launch = () => launchChrome({ executablePath: CHROME, headless: true, defaultViewport: null, protocolTimeout: 180_000, args: ARGS })

async function openPage(context, url) {
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  // The lab serves one missing resource on every load.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource: the server responded with a status of 404')) errors.push(message.text())
  })
  await page.setViewport(VIEWPORT)
  await page.goto(url, { waitUntil: 'load' })
  return { page, errors }
}

function sceneCanvas() {
  return [...document.querySelectorAll('canvas')]
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] ?? null
}

// ── frame ──────────────────────────────────────────────────────────────

async function frameMode() {
  const scenes = [
    {
      id: 'workspace',
      url: workspaceUrl,
      ready: workspaceReady,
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
            if (canvas[0] !== Math.round(VIEWPORT.width * RATIO[level])) throw new Error(scene.id + ' at ' + level + ' drew a ' + canvas[0] + ' px wide canvas, expected ' + Math.round(VIEWPORT.width * RATIO[level]))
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

// ── box ────────────────────────────────────────────────────────────────

// The canvas box must cover whole canvas pixels at the ratio the canvas
// draws at, or three's floor(size × ratio) rows stretch over a fractional
// height and the scene resamples. The parent is set to a size whose half
// pixels are not whole canvas pixels at 1.5, so a box rounded to device
// pixels (0.5 px at device scale 2) fails at medium. Device scale 1 at high
// is the native 1:1 case. Each row also fails when the box leaves its parent.
const BOX_PARENT = { width: 1000.5, height: 700.5 }
async function boxMode() {
  const cases = [
    { level: 'high', scale: 1, ratio: 1 },
    { level: 'high', scale: 2, ratio: 2 },
    { level: 'medium', scale: 2, ratio: 1.5 },
    { level: 'low', scale: 2, ratio: 1 },
  ]
  const browser = await launch()
  const rows = []
  const failures = []
  try {
    for (const c of cases) {
      const context = await browser.createBrowserContext()
      try {
        const page = await context.newPage()
        await page.setViewport({ ...VIEWPORT, deviceScaleFactor: c.scale })
        await page.goto(workspaceUrl(LAB_URL, c.level), { waitUntil: 'load' })
        await page.waitForFunction(workspaceReady, { timeout: 60_000 })
        const read = await page.evaluate(async (source, parentSize) => {
          const canvas = new Function('return (' + source + ')()')()
          const box = canvas.parentElement
          const parent = box.parentElement
          parent.style.width = parentSize.width + 'px'
          parent.style.height = parentSize.height + 'px'
          await new Promise((resolve) => setTimeout(resolve, 1500))
          const boxRect = box.getBoundingClientRect()
          const parentRect = parent.getBoundingClientRect()
          return { box: [boxRect.width, boxRect.height], parent: [parentRect.width, parentRect.height], canvas: [canvas.width, canvas.height] }
        }, sceneCanvas.toString(), BOX_PARENT)
        const covered = read.box.map((side) => side * c.ratio)
        const row = { ...c, ...read, covered }
        rows.push(row)
        const name = c.level + ' at device scale ' + c.scale
        console.log(name + ': box ' + read.box.join('x') + ' in ' + read.parent.join('x') + ', canvas ' + read.canvas.join('x') + ' over ' + covered.map((v) => +v.toFixed(3)).join('x'))
        if (read.canvas.some((rows, axis) => Math.abs(rows - covered[axis]) > 1e-3)) failures.push(name + ': canvas ' + read.canvas.join('x') + ' stretched over ' + covered.join('x') + ' canvas pixels')
        if (read.box.some((side, axis) => side > read.parent[axis] + 1e-3)) failures.push(name + ': box ' + read.box.join('x') + ' leaves its parent ' + read.parent.join('x'))
      } finally {
        await context.close()
      }
    }
  } finally {
    await browser.close()
  }
  if (failures.length) {
    console.error('quality box: FAIL\n  ' + failures.join('\n  '))
    process.exitCode = 1
  }
  return { rows, failures }
}

const run = MODE === 'frame' ? frameMode : MODE === 'box' ? boxMode : null
if (!run) throw new Error('Set MODE to frame or box')
const result = await run()
writeFileSync(join(OUT, MODE + '.json'), JSON.stringify(result, null, 2))
console.log('wrote ' + join(OUT, MODE + '.json'))
