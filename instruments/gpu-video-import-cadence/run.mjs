// Video import cadence probe for `@petepetrash/munari/gpu` external-texture
// slots. Draws N playing videos every frame in hardware Chrome and reports, per
// render(): importExternalTexture calls, new external textures, group-1 bind
// groups, video frames presented, render() CPU time and GPU pass time. Asserts
// that group-1 bind groups are created only for new external textures, then
// reruns with the per-draw rebuild put back (Vite source fault) to show the
// assertion fails on it. Also times a pass that samples `texture_external` k
// times per pixel against one that samples an `rgba8unorm` copy (report only),
// and checks in raw WebGPU that a bind group stays valid once its external
// texture is imported again (asserted) and whether an import submitted in a
// later task without a new import fails (reported).
// Run with `STRICT_CAPABILITY=1 node instruments/gpu-video-import-cadence/run.mjs`.

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { requireChrome } from '../findChrome.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const filmFsPath = path.join(labRoot, 'src', 'scenes', 'genie', 'film.mp4')
assert.ok(existsSync(filmFsPath), `Missing film asset at ${filmFsPath}`)

const strict = process.env.STRICT_CAPABILITY === '1'
const CARDS = Number(process.env.CARDS ?? '6')
const PAIRED_ROUNDS = Number(process.env.PAIRED_ROUNDS ?? '9')
const BOOTSTRAP_RESAMPLES = 20_000
const WARMUP_MS = 1000
const MEASURE_MS = 3000
const PAUSED_MS = 600
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const REBUILD_GUARD = '    if (changed || !boundGroup1) {'

function rebuildEveryDraw() {
  return {
    name: 'import-cadence-rebuild-every-draw',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('/gpu/externalTexture.ts')) return null
      assert.equal(code.split(REBUILD_GUARD).length, 2, `fault marker missing from ${id}`)
      return code.replace(REBUILD_GUARD, '    if (changed || !boundGroup1 || drawResources.length > 0) {')
    },
  }
}

function pages() {
  const page = (route, entry) => ({ route, entry })
  const routes = [
    page('/__import-cadence__.html', 'importCadenceFixture.tsx'),
    page('/__tap-cost__.html', 'tapCostPage.ts'),
    page('/__external-expiry__.html', 'externalExpiryPage.ts'),
  ]
  return {
    name: 'import-cadence-pages',
    configureServer(vite) {
      vite.middlewares.use('/favicon.ico', (_req, res) => {
        res.statusCode = 204
        res.end()
      })
      vite.middlewares.use((_req, res, next) => {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
        next()
      })
      for (const { route, entry } of routes) {
        vite.middlewares.use(route, async (req, res, next) => {
          try {
            const raw = `<!doctype html><html><body style="margin:0;background:#111"><div id="root"></div><script type="module" src="/@fs/${here}/${entry}"></script></body></html>`
            res.setHeader('content-type', 'text/html')
            res.end(await vite.transformIndexHtml(req.originalUrl ?? route, raw))
          } catch (err) {
            next(err)
          }
        })
      }
    },
  }
}

async function startServer(fault) {
  const server = await createServer({
    root: labRoot,
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
    plugins: fault ? [rebuildEveryDraw(), pages()] : [pages()],
  })
  await server.listen()
  return { server, baseUrl: `http://127.0.0.1:${server.httpServer.address().port}` }
}

function watchErrors(page) {
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e)}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  return errors
}

async function measureCadence(browser, fault) {
  const { server, baseUrl } = await startServer(fault)
  try {
    const page = await browser.newPage()
    const errors = watchErrors(page)
    await page.setViewport({ width: 800, height: 460, deviceScaleFactor: 1 })
    const film = encodeURIComponent(`/@fs/${filmFsPath}`)
    await page.goto(`${baseUrl}/__import-cadence__.html?n=${CARDS}&film=${film}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__importCadence?.ready(), { timeout: 30_000 })
    const isolated = await page.evaluate(() => window.__importCadence.crossOriginIsolated())
    const hardware = await page.evaluate(() => window.__importCadence.hardwareAdapter())
    if (strict) assert.equal(hardware, true, 'STRICT_CAPABILITY=1 requires a hardware WebGPU adapter')

    await sleep(WARMUP_MS)
    const before = await page.screenshot({ encoding: 'base64' })
    await page.evaluate(() => window.__importCadence.reset())
    await sleep(MEASURE_MS)
    const playing = await page.evaluate(() => window.__importCadence.summarize())
    const after = await page.screenshot({ encoding: 'base64' })

    await page.evaluate(() => window.__importCadence.pauseAll())
    await sleep(200)
    await page.evaluate(() => window.__importCadence.reset())
    await sleep(PAUSED_MS)
    const paused = await page.evaluate(() => window.__importCadence.summarize())
    const validationErrors = await page.evaluate(() => window.__importCadence.validationErrors())
    await page.close()
    return { crossOriginIsolated: isolated, playing, paused, pixelsChanged: before !== after, validationErrors, errors }
  } finally {
    await server.close()
  }
}

async function runRawPage(browser, route, resultName) {
  const { server, baseUrl } = await startServer(false)
  try {
    const page = await browser.newPage()
    const errors = watchErrors(page)
    const film = encodeURIComponent(`/@fs/${filmFsPath}`)
    await page.goto(`${baseUrl}${route}?film=${film}`, { waitUntil: 'load' })
    const result = await page.evaluate((name) => window[name], resultName)
    await page.close()
    return { ...result, errors }
  } finally {
    await server.close()
  }
}

function bindGroupsOnlyForNewImports(run) {
  return run.playing.externalBindGroups <= run.playing.newExternalTextures
}

const browser = await puppeteer.launch({
  executablePath: requireChrome(),
  headless: true,
  args: [
    ...WEBGPU_CHROME_ARGS,
    '--enable-features=CanvasDrawElement',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    ...(process.env.CI ? ['--no-sandbox'] : []),
  ],
})

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// Percentile bootstrap of the median paired difference, with a fixed seed so a
// run's interval can be recomputed from its printed rounds.
function bootstrapMedian(diffs) {
  let seed = 12345
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const medians = []
  for (let i = 0; i < BOOTSTRAP_RESAMPLES; i++) {
    medians.push(median(diffs.map(() => diffs[Math.floor(next() * diffs.length)])))
  }
  medians.sort((a, b) => a - b)
  const round = (n) => Number(n.toFixed(4))
  return {
    pairs: diffs.length,
    median: round(median(diffs)),
    ci95: [round(medians[Math.floor(BOOTSTRAP_RESAMPLES * 0.025)]), round(medians[Math.floor(BOOTSTRAP_RESAMPLES * 0.975)])],
    positive: diffs.filter((d) => d > 0).length,
  }
}

try {
  const rounds = []
  for (let round = 0; round < PAIRED_ROUNDS; round++) {
    const faultFirst = round % 2 === 1
    const first = await measureCadence(browser, faultFirst)
    const second = await measureCadence(browser, !faultFirst)
    rounds.push(faultFirst ? { cadence: second, fault: first } : { cadence: first, fault: second })
  }
  const tapCost = await runRawPage(browser, '/__tap-cost__.html', '__tapCost')
  const expiry = await runRawPage(browser, '/__external-expiry__.html', '__externalExpiry')
  const cpuSaved = (phase) =>
    bootstrapMedian(rounds.map((r) => r.fault[phase].renderCpuMs.mean - r.cadence[phase].renderCpuMs.mean))

  console.log(
    JSON.stringify(
      {
        probe: 'gpu-video-import-cadence',
        cards: CARDS,
        measureMs: MEASURE_MS,
        pairedRounds: PAIRED_ROUNDS,
        renderCpuMsSavedPerRender: { playing: cpuSaved('playing'), paused: cpuSaved('paused') },
        expiry,
        rounds,
        tapCost,
      },
      null,
      2,
    ),
  )

  assert.deepEqual(expiry.errors, [], `expiry page browser errors: ${expiry.errors.join('; ')}`)
  assert.equal(expiry.reimportedSubmitError, null, `a bind group failed after its external texture was imported again: ${expiry.reimportedSubmitError}`)
  if (expiry.staleSubmitError === null) {
    console.log('NOTE: an external texture stayed valid in a later task without a new import; decisions.md #85 says imports cannot be skipped, so re-measure.')
  }

  for (const { cadence, fault } of rounds) {
    assert.equal(cadence.crossOriginIsolated, true, 'fixture must be cross-origin isolated for 5 µs timer resolution')
    assert.deepEqual(cadence.errors, [], `browser errors: ${cadence.errors.join('; ')}`)
    assert.deepEqual(cadence.validationErrors, [], `WebGPU validation errors: ${cadence.validationErrors.join('; ')}`)
    assert.ok(cadence.playing.renders >= 60, `expected at least 60 renders in ${MEASURE_MS} ms, got ${cadence.playing.renders}`)
    assert.ok(cadence.playing.videoFramesPresented > 0, 'expected the playing videos to present frames')
    assert.ok(cadence.pixelsChanged, 'expected the cards to show new video frames while playing')
    assert.ok(cadence.playing.importCalls >= cadence.playing.renders * CARDS, 'expected an import per card per render')
    assert.ok(
      bindGroupsOnlyForNewImports(cadence),
      `group-1 bind groups (${cadence.playing.externalBindGroups}) exceed new external textures (${cadence.playing.newExternalTextures})`,
    )
    assert.ok(cadence.paused.renders > 0, 'expected renders while paused')
    assert.equal(cadence.paused.externalBindGroups, 0, 'expected no group-1 bind groups while every video is paused')

    assert.deepEqual(fault.errors, [], `fault run browser errors: ${fault.errors.join('; ')}`)
    assert.equal(
      bindGroupsOnlyForNewImports(fault),
      false,
      `the rebuild-every-draw fault went undetected: ${fault.playing.externalBindGroups} bind groups, ${fault.playing.newExternalTextures} new external textures`,
    )
  }

  if (strict && tapCost.skipped) assert.fail(`tap cost skipped: ${tapCost.skipped}`)
  if (strict && !tapCost.skipped) assert.equal(tapCost.hardwareAdapter, true, 'STRICT_CAPABILITY=1 requires a hardware adapter for the tap cost pass')
  assert.deepEqual(tapCost.errors, [], `tap cost browser errors: ${tapCost.errors.join('; ')}`)
  if (!tapCost.skipped) assert.deepEqual(tapCost.validationErrors, [], `tap cost WebGPU errors: ${tapCost.validationErrors.join('; ')}`)
} finally {
  await browser.close()
}
