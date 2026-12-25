// First video frame probe for `@petepetrash/munari/gpu` video slots. Builds one
// page against a built package, loads it in a fresh page 15 times in hardware Chrome,
// and reports from navigation start when the video can first be drawn (`loadeddata`),
// when its picture first reaches the canvas, and the difference. That difference is
// what a late-loading slot would lengthen. With BEFORE_DIST set to another built
// package, the two builds alternate load by load and the report adds the paired
// difference of that gap with a seeded percentile-bootstrap 95% interval. A chunk
// that the server holds back for DELAY_MS must lengthen the gap by about that much,
// which shows the probe sees a late chunk.
// Run with `STRICT_CAPABILITY=1 node instruments/gpu-video-first-frame/run.mjs` after
// `npm run build`.
// Limits: a local server, one 600 × 396 H.264 clip and headless Chrome at 60 Hz.

import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build, preview } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const filmFsPath = path.join(repoRoot, 'apps', 'lab', 'src', 'scenes', 'genie', 'film.mp4')
assert.ok(existsSync(filmFsPath), `Missing film asset at ${filmFsPath}`)

const strict = process.env.STRICT_CAPABILITY === '1'
const ROUNDS = Number(process.env.ROUNDS ?? '15')
const DELAY_MS = Number(process.env.DELAY_MS ?? '100')
const BOOTSTRAP_RESAMPLES = 20_000
const AFTER_DIST = path.resolve(process.env.AFTER_DIST ?? path.join(repoRoot, 'packages', 'react', 'dist'))
const BEFORE_DIST = process.env.BEFORE_DIST ? path.resolve(process.env.BEFORE_DIST) : null
const SLOTS = ['copy', 'external']

const workDir = mkdtempSync(path.join(tmpdir(), 'first-frame-'))

async function serve(name, dist, delayedChunk) {
  const root = path.join(workDir, name)
  const outDir = path.join(root, 'out')
  mkdirSync(root, { recursive: true })
  writeFileSync(
    path.join(root, 'index.html'),
    `<!doctype html><html><body style="margin:0;background:#111"><div id="root"></div><script type="module" src="/@fs/${here}/firstFrameFixture.tsx"></script></body></html>`,
  )
  await build({
    configFile: false,
    root,
    logLevel: 'silent',
    mode: 'production',
    resolve: {
      alias: [
        { find: /^@petepetrash\/munari\/gpu$/, replacement: path.join(dist, 'gpu.js') },
        { find: /^@petepetrash\/munari\/style\.css$/, replacement: path.join(dist, 'style.css') },
      ],
    },
    build: { outDir, emptyOutDir: true, minify: true, reportCompressedSize: false, modulePreload: false },
  })
  copyFileSync(filmFsPath, path.join(outDir, 'film.mp4'))
  const server = await preview({
    configFile: false,
    root,
    logLevel: 'silent',
    build: { outDir },
    preview: {
      host: '127.0.0.1',
      port: 0,
      headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
    },
    plugins: [
      {
        name: 'first-frame-delay',
        configurePreviewServer(vite) {
          vite.middlewares.use((req, _res, next) => {
            if (delayedChunk && req.url?.includes(delayedChunk)) setTimeout(next, DELAY_MS)
            else next()
          })
        },
      },
    ],
  })
  const address = server.httpServer.address()
  return { server, base: `http://127.0.0.1:${address.port}` }
}

const browser = await launchChrome({
  executablePath: requireChrome(),
  headless: true,
  args: [
    ...WEBGPU_CHROME_ARGS,
    '--enable-features=CanvasDrawElement',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ],
})

async function load(target, slot) {
  const page = await browser.newPage()
  try {
    await page.setCacheEnabled(false)
    await page.setViewport({ width: 400, height: 300, deviceScaleFactor: 1 })
    await page.goto(`${target.base}/index.html?slot=${slot}&film=/film.mp4`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__firstFrame?.done(), { timeout: 15_000 })
    const result = await page.evaluate(() => ({
      marks: window.__firstFrame.marks(),
      hardware: window.__firstFrame.hardwareAdapter(),
      errors: window.__firstFrame.validationErrors(),
    }))
    if (strict) assert.equal(result.hardware, true, 'STRICT_CAPABILITY=1 requires a hardware WebGPU adapter')
    assert.deepEqual(result.errors, [], 'WebGPU validation errors')
    const { loaded, firstRender, firstPicture } = result.marks
    assert.ok(loaded !== null && firstRender !== null && firstPicture !== null, 'a mark is missing')
    return { loaded, firstRender, firstPicture, gap: firstPicture - loaded }
  } finally {
    await page.close()
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function bootstrapMedian(diffs) {
  let seed = 12345
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const medians = []
  for (let i = 0; i < BOOTSTRAP_RESAMPLES; i++) medians.push(median(diffs.map(() => diffs[Math.floor(next() * diffs.length)])))
  medians.sort((a, b) => a - b)
  const round = (n) => Number(n.toFixed(2))
  return {
    pairs: diffs.length,
    median: round(median(diffs)),
    ci95: [round(medians[Math.floor(BOOTSTRAP_RESAMPLES * 0.025)]), round(medians[Math.floor(BOOTSTRAP_RESAMPLES * 0.975)])],
  }
}

const summarize = (samples) => {
  const round = (n) => Number(n.toFixed(1))
  return {
    samples: samples.length,
    loadedMs: round(median(samples.map((s) => s.loaded))),
    firstRenderMs: round(median(samples.map((s) => s.firstRender))),
    firstPictureMs: round(median(samples.map((s) => s.firstPicture))),
    gapMs: round(median(samples.map((s) => s.gap))),
    gapRange: [round(Math.min(...samples.map((s) => s.gap))), round(Math.max(...samples.map((s) => s.gap)))],
  }
}

const targets = { after: await serve('after', AFTER_DIST, null) }
if (BEFORE_DIST) targets.before = await serve('before', BEFORE_DIST, null)
targets.afterDelayed = await serve('after-delayed', AFTER_DIST, 'videoDrawCoordinator')

try {
  const report = {}
  for (const slot of SLOTS) {
    const names = Object.keys(targets)
    const samples = Object.fromEntries(names.map((name) => [name, []]))
    await load(targets.after, slot)
    for (let round = 0; round < ROUNDS; round++) {
      const order = round % 2 === 0 ? names : [...names].reverse()
      for (const name of order) samples[name].push(await load(targets[name], slot))
    }
    const entry = Object.fromEntries(names.map((name) => [name, summarize(samples[name])]))
    const gapDifference = (from, to) => bootstrapMedian(samples[to].map((s, i) => s.gap - samples[from][i].gap))
    if (BEFORE_DIST) entry.afterMinusBeforeGapMs = gapDifference('before', 'after')
    entry.delayedMinusAfterGapMs = gapDifference('after', 'afterDelayed')
    assert.ok(
      entry.delayedMinusAfterGapMs.median >= DELAY_MS / 2,
      `a chunk held back ${DELAY_MS} ms lengthened the ${slot} gap by only ${entry.delayedMinusAfterGapMs.median} ms`,
    )
    report[slot] = entry
  }
  console.log(JSON.stringify({ probe: 'gpu-video-first-frame', rounds: ROUNDS, delayMs: DELAY_MS, report }, null, 2))
} finally {
  await browser.close()
  await Promise.all(Object.values(targets).map((target) => target.server.close()))
  rmSync(workDir, { recursive: true, force: true })
}
