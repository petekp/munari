// anchor-measure-cost — what measuring a paint's anchors costs at each read
// of the DOM.
//
// Every paint measures each `data-munari-anchor` box when it reads the DOM
// and stamps the boxes on its receipt (decisions/surface.md #134). That is a
// subtree query on every paint, and a rect read per anchor where there are
// anchors. This probe times the measurement inside the served library, per
// read, in lab scenes with anchors and without, on both capture engines,
// while the viewport width sweeps so the scenes repaint.
//
// The page is served cross-origin isolated, so performance.now resolves to
// 5 µs; the run records `crossOriginIsolated` and fails without it, since a
// 100 µs timer cannot resolve the cost.
//
// Limits: headless Chrome at DPR 2, the Vite development build, this
// machine's CPU. HTML-in-canvas reads inside its paint event, where layout
// is already clean. snapDOM reads when a capture starts, where layout can be
// dirty, and the first rect read then lays out: the timed span includes that
// layout, which snapDOM's own clone would otherwise force a moment later, so
// its number is an upper bound on what the measurement adds.
//
// Environment: ANCHOR_COST_SCENES=<comma list>, ENGINES=<comma list of
// html-in-canvas,snapdom>, SWEEPS (3), CHROME_PATH.
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { sourcePatches } from './sourcePatches.mjs'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const SCENES = (process.env.ANCHOR_COST_SCENES ?? 'knobs,genie,controls,plume,review-notes,tear-planner').split(',')
const ENGINES = (process.env.ENGINES ?? 'html-in-canvas,snapdom').split(',')
const SWEEPS = Number(process.env.SWEEPS ?? 3)
const SETTLE_MS = 4000
const MIN_READS = 10
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function summary(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  const mean = sorted.reduce((sum, v) => sum + v, 0) / n
  const sd = Math.sqrt(sorted.reduce((sum, v) => sum + (v - mean) ** 2, 0) / Math.max(1, n - 1))
  const half = 1.96 * sd / Math.sqrt(n)
  const us = (ms) => Math.round(ms * 1000)
  const at = (q) => sorted[Math.min(n - 1, Math.round(q * (n - 1)))]
  return { n, meanUs: us(mean), ci95Us: [us(mean - half), us(mean + half)], p50Us: us(at(0.5)), p99Us: us(at(0.99)), maxUs: us(sorted[n - 1]) }
}

const chrome = findChrome()
assert.ok(chrome, 'Set CHROME_PATH to an installed Chrome executable')
const server = await createServer({
  root: path.join(ROOT, 'apps', 'lab'),
  server: { host: '127.0.0.1', port: 0, headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } },
  plugins: [sourcePatchPlugin('anchor-measure-cost', sourcePatches)],
  logLevel: 'warn',
})
await server.listen()
const base = `http://127.0.0.1:${server.httpServer.address().port}`
const rows = []
try {
  for (const engine of ENGINES) {
    const feature = engine === 'html-in-canvas' ? '--enable-features=CanvasDrawElement' : '--disable-features=CanvasDrawElement'
    const browser = await launchChrome({
      executablePath: chrome,
      headless: true,
      args: [...WEBGPU_CHROME_ARGS, feature, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--window-size=1280,900'],
    })
    try {
      for (const scene of SCENES) {
        const page = await browser.newPage()
        await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 })
        const errors = []
        page.on('pageerror', (error) => errors.push(String(error)))
        await page.goto(`${base}/?scene=${scene}&bare${engine === 'snapdom' ? '&capture=snapdom' : ''}`, { waitUntil: 'load' })
        await sleep(SETTLE_MS)
        const setup = await page.evaluate(() => ({ isolated: crossOriginIsolated, engine: window.__munari?.engine?.() ?? null }))
        assert.ok(setup.isolated, `${scene}: the page is not cross-origin isolated, so its timer cannot resolve microseconds`)
        assert.equal(setup.engine, engine, `${scene}: the page installed a different capture engine`)
        await page.evaluate(() => { window.__anchorCost = [] })
        for (let sweep = 0; sweep < SWEEPS; sweep++) {
          for (const width of [1240, 1180, 1120, 1060, 1000, 1060, 1120, 1180, 1240, 1280]) {
            await page.setViewport({ width, height: 900, deviceScaleFactor: 2 })
            await sleep(120)
          }
        }
        await sleep(500)
        const reads = await page.evaluate(() => window.__anchorCost)
        assert.ok(reads.length >= MIN_READS, `${scene} on ${engine}: ${reads.length} reads in the sweep`)
        const anchored = reads.filter((read) => read.anchors > 0)
        const bare = reads.filter((read) => read.anchors <= 0)
        const elements = reads.map((read) => read.elements).sort((a, b) => a - b)
        rows.push({
          engine,
          scene,
          reads: reads.length,
          sources: new Set(reads.map((read) => read.label)).size,
          maxAnchors: Math.max(...reads.map((read) => read.anchors)),
          medianElements: elements[Math.floor(elements.length / 2)],
          maxElements: elements.at(-1),
          withAnchors: anchored.length ? summary(anchored.map((read) => read.ms)) : null,
          withoutAnchors: bare.length ? summary(bare.map((read) => read.ms)) : null,
          errors,
        })
        await page.close()
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
assert.ok(rows.some((row) => row.withAnchors), 'No scene measured a paint with anchors')
console.log(JSON.stringify({ chrome, rows }, null, 2))
