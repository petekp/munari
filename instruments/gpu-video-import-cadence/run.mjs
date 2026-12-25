// Video import cadence probe for `@petepetrash/munari/gpu` video slots. Draws N
// playing videos every frame in hardware Chrome through `external-texture` and
// `video-copy` slots and reports, per render(): imports, copies, new external
// textures, group-1 bind groups, video frames presented, render() CPU time and
// GPU pass time at 1 and 5 reads per pixel. Asserts that external slots build
// group-1 bind groups only for new external textures and that copy slots copy
// only for new frames, then reruns each with a Vite source fault (rebuild every
// draw, copy every draw) to show the assertion fails on it. Compares the two
// kinds' pixels on paused frames, with a flipped-copy fault as the control.
// Times, in raw WebGPU, a pass that samples `texture_external` k times per
// pixel against one that samples an `rgba8unorm` copy, and the GPU cost of one
// copy (report only). Checks that a bind group stays valid once its external
// texture is imported again (asserted) and whether an import submitted in a
// later task without a new import fails (reported).
// Run with `STRICT_CAPABILITY=1 node instruments/gpu-video-import-cadence/run.mjs`.
// CARDS and PAIRED_ROUNDS size a run. Limits: one clip, no VideoFrame source and
// headless Chrome at 60 Hz. GPU time leaves out decoding and compositing.

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { sourcePatches } from './sourcePatches.mjs'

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

const PARITY_SEEK_S = 1.2
// decisions.md #85 records the external path within 1/255 of a copy.
const PARITY_MAX_DIFF = 1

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

async function startServer(faults = []) {
  const server = await createServer({
    root: labRoot,
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
    plugins: [...(faults.length > 0 ? [sourcePatchPlugin('import-cadence-faults', sourcePatches, () => ({ faults }))] : []), pages()],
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

const GAP = 16

async function openFixture(browser, { slot, taps = 1, faults = [], cards = CARDS, cardW = 240, cardH = 135, filter = 'linear', shadow = 'none' }) {
  const { server, baseUrl } = await startServer(faults)
  const page = await browser.newPage()
  const errors = watchErrors(page)
  const columns = Math.min(3, cards)
  const width = Math.max(800, GAP + columns * (cardW + GAP))
  const height = Math.max(460, GAP + Math.ceil(cards / columns) * (cardH + GAP))
  await page.setViewport({ width, height, deviceScaleFactor: 1 })
  const film = encodeURIComponent(`/@fs/${filmFsPath}`)
  const query = `n=${cards}&slot=${slot}&taps=${taps}&cardW=${cardW}&cardH=${cardH}&filter=${filter}&shadow=${shadow}&film=${film}`
  await page.goto(`${baseUrl}/__import-cadence__.html?${query}`, { waitUntil: 'load' })
  return { server, page, errors }
}

async function measureCadence(browser, variant) {
  const { server, page, errors } = await openFixture(browser, variant)
  try {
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
    return { variant, crossOriginIsolated: isolated, playing, paused, pixelsChanged: before !== after, validationErrors, errors }
  } finally {
    await server.close()
  }
}

// `exact` draws each card at the clip's 600×396 with nearest filtering, so
// both paths return one converted texel per pixel. The linear layouts filter
// the YUV planes on the external path and the 8-bit RGB copy on the other, so
// they differ by filtering order and are reported, not asserted.
const PARITY_LAYOUTS = {
  exact: { cards: 2, cardW: 600, cardH: 396, filter: 'nearest' },
  native: { cards: 2, cardW: 600, cardH: 396, filter: 'linear' },
  scaled: { cards: 6, cardW: 240, cardH: 135, filter: 'linear' },
}

async function measureParity(browser, layout, faults) {
  const { server, page, errors } = await openFixture(browser, { slot: 'compare', faults, ...PARITY_LAYOUTS[layout] })
  try {
    await page.waitForFunction(() => window.__importCadence?.ready(), { timeout: 30_000 })
    await sleep(WARMUP_MS)
    await page.evaluate((s) => window.__importCadence.pauseAllAt(s), PARITY_SEEK_S)
    await sleep(500)
    const parity = await page.evaluate(() => window.__importCadence.comparePairs())
    const validationErrors = await page.evaluate(() => window.__importCadence.validationErrors())
    await page.close()
    return { layout, faults, ...parity, validationErrors, errors }
  } finally {
    await server.close()
  }
}

async function runRawPage(browser, route, resultName) {
  const { server, baseUrl } = await startServer()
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

// A copy made at the reset boundary for a frame presented just before it can
// count without its frame, at most one per card.
function copiesOnlyForNewFrames(run) {
  return run.playing.copies <= run.playing.videoFramesPresented + CARDS && run.paused.copies === 0
}

function copyMatchesExternal(run) {
  return run.maxDiff <= PARITY_MAX_DIFF
}

const VARIANTS = [
  { name: 'external', slot: 'external', taps: 1 },
  { name: 'externalRebuildFault', slot: 'external', taps: 1, faults: ['rebuild'] },
  { name: 'copy', slot: 'copy', taps: 1 },
  { name: 'externalK5', slot: 'external', taps: 5 },
  { name: 'copyK5', slot: 'copy', taps: 5 },
]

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
    const first = round % VARIANTS.length
    const order = [...VARIANTS.slice(first), ...VARIANTS.slice(0, first)]
    const results = {}
    for (const variant of order) results[variant.name] = await measureCadence(browser, variant)
    rounds.push(results)
  }
  const copyFault = await measureCadence(browser, { name: 'copyEveryDrawFault', slot: 'copy', taps: 1, faults: ['copyEveryDraw'] })
  const bentShadow = await measureCadence(browser, { name: 'externalBentShadow', slot: 'external', taps: 1, shadow: 'bent' })
  const bentShadowFault = await measureCadence(browser, { name: 'externalBentShadowNoMaskFault', slot: 'external', taps: 1, shadow: 'bent', faults: ['noVideoMask'] })
  const parity = await measureParity(browser, 'exact', [])
  const flippedParity = await measureParity(browser, 'exact', ['copyFlip'])
  const colorSpaceParity = await measureParity(browser, 'exact', ['copyColorSpace'])
  const linearParity = await measureParity(browser, 'native', [])
  const scaledParity = await measureParity(browser, 'scaled', [])
  const tapCost = await runRawPage(browser, '/__tap-cost__.html', '__tapCost')
  const expiry = await runRawPage(browser, '/__external-expiry__.html', '__externalExpiry')
  const cpuSaved = (phase) =>
    bootstrapMedian(rounds.map((r) => r.externalRebuildFault[phase].renderCpuMs.mean - r.external[phase].renderCpuMs.mean))
  const medianOver = (name, pick) => Number(median(rounds.map((r) => pick(r[name]))).toFixed(4))
  const gpuPassP50 = (name) => medianOver(name, (run) => run.playing.gpuPassMs.p50)
  const gpuPassMs = {
    external: { k1: gpuPassP50('external'), k5: gpuPassP50('externalK5') },
    copy: { k1: gpuPassP50('copy'), k5: gpuPassP50('copyK5') },
  }
  const perExtraReadMs = {
    external: Number(((gpuPassMs.external.k5 - gpuPassMs.external.k1) / 4).toFixed(4)),
    copy: Number(((gpuPassMs.copy.k5 - gpuPassMs.copy.k1) / 4).toFixed(4)),
  }
  const copiesPerRender = {
    playing: medianOver('copy', (run) => run.playing.perRender.copies),
    framesPresentedPerRender: medianOver('copy', (run) => run.playing.perRender.videoFramesPresented),
    paused: medianOver('copy', (run) => run.paused.perRender.copies),
    copyEveryDrawFault: copyFault.playing.perRender.copies,
  }

  console.log(
    JSON.stringify(
      {
        probe: 'gpu-video-import-cadence',
        cards: CARDS,
        measureMs: MEASURE_MS,
        pairedRounds: PAIRED_ROUNDS,
        renderCpuMsSavedPerRender: { playing: cpuSaved('playing'), paused: cpuSaved('paused') },
        copiesPerRender,
        gpuPassMsMedianOfRoundP50: gpuPassMs,
        perExtraReadMsInFixture: perExtraReadMs,
        parity: {
          copyVsExternal: parity,
          flippedCopyFault: flippedParity,
          displayP3CopyFault: colorSpaceParity,
          linearReportOnly: linearParity,
          scaledReportOnly: scaledParity,
        },
        expiry,
        tapCost,
        copyFault,
        bentShadow,
        bentShadowFault,
        rounds,
      },
      null,
      2,
    ),
  )

  assert.deepEqual(expiry.errors, [], `expiry page browser errors: ${expiry.errors.join('; ')}`)
  for (const run of [bentShadow, bentShadowFault]) {
    assert.deepEqual(run.errors, [], `${run.variant.name} browser errors: ${run.errors.join('; ')}`)
    assert.deepEqual(run.validationErrors, [], `${run.variant.name} WebGPU validation errors: ${run.validationErrors.join('; ')}`)
    assert.ok(run.playing.renders >= 60, `${run.variant.name}: expected at least 60 renders in ${MEASURE_MS} ms, got ${run.playing.renders}`)
  }
  assert.ok(bentShadow.pixelsChanged, 'externalBentShadow: expected the cards to show new video frames while playing')
  assert.ok(
    bentShadow.playing.shadowMaskDraws >= bentShadow.playing.renders * CARDS,
    `externalBentShadow: ${bentShadow.playing.shadowMaskDraws} shadow-mask draws for ${bentShadow.playing.renders} renders of ${CARDS} cards; each card should draw its mask every render`,
  )
  assert.equal(bentShadowFault.playing.shadowMaskDraws, 0, 'noVideoMask fault: the shadow-mask count must fall to zero when video cards offer no mask bind group')
  assert.equal(expiry.reimportedSubmitError, null, `a bind group failed after its external texture was imported again: ${expiry.reimportedSubmitError}`)
  if (expiry.staleSubmitError === null) {
    console.log('NOTE: an external texture stayed valid in a later task without a new import; decisions.md #85 says imports cannot be skipped, so re-measure.')
  }

  for (const { external: cadence, externalRebuildFault: fault, copy, copyK5, externalK5 } of rounds) {
    for (const run of [cadence, externalK5, copy, copyK5]) {
      assert.deepEqual(run.errors, [], `${run.variant.name} browser errors: ${run.errors.join('; ')}`)
      assert.deepEqual(run.validationErrors, [], `${run.variant.name} WebGPU validation errors: ${run.validationErrors.join('; ')}`)
      assert.ok(run.playing.renders >= 60, `${run.variant.name}: expected at least 60 renders in ${MEASURE_MS} ms, got ${run.playing.renders}`)
      assert.ok(run.pixelsChanged, `${run.variant.name}: expected the cards to show new video frames while playing`)
      assert.ok(run.playing.gpuPassMs.samples > 0, `${run.variant.name}: expected GPU pass timings`)
    }
    for (const run of [copy, copyK5]) {
      assert.equal(run.playing.importCalls, 0, `${run.variant.name}: a copy slot imported an external texture`)
      assert.ok(run.playing.videoFramesPresented > 0, `${run.variant.name}: expected the playing videos to present frames`)
      assert.ok(
        copiesOnlyForNewFrames(run),
        `${run.variant.name}: ${run.playing.copies} copies for ${run.playing.videoFramesPresented} new frames while playing, ${run.paused.copies} while paused`,
      )
      assert.equal(run.playing.group1BindGroups, 0, `${run.variant.name}: a copy slot rebuilt its bind group without a new texture`)
      assert.equal(run.paused.group1BindGroups, 0, `${run.variant.name}: a copy slot built a bind group while paused`)
    }

    assert.equal(cadence.crossOriginIsolated, true, 'fixture must be cross-origin isolated for 5 µs timer resolution')
    assert.ok(cadence.playing.videoFramesPresented > 0, 'expected the playing videos to present frames')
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

  assert.deepEqual(copyFault.errors, [], `copy fault run browser errors: ${copyFault.errors.join('; ')}`)
  assert.equal(
    copiesOnlyForNewFrames(copyFault),
    false,
    `the copy-every-draw fault went undetected: ${copyFault.playing.copies} copies, ${copyFault.playing.videoFramesPresented} new frames`,
  )

  for (const run of [parity, flippedParity, colorSpaceParity, linearParity, scaledParity]) {
    assert.deepEqual(run.errors, [], `parity run browser errors: ${run.errors.join('; ')}`)
    assert.deepEqual(run.validationErrors, [], `parity run WebGPU validation errors: ${run.validationErrors.join('; ')}`)
  }
  assert.ok(
    copyMatchesExternal(parity),
    `video-copy colors or orientation differ from external-texture: maxDiff=${parity.maxDiff}`,
  )
  for (const fault of [flippedParity, colorSpaceParity]) {
    assert.equal(
      copyMatchesExternal(fault),
      false,
      `the ${fault.faults.join(',')} fault went undetected: maxDiff=${fault.maxDiff}`,
    )
  }

  if (strict && tapCost.skipped) assert.fail(`tap cost skipped: ${tapCost.skipped}`)
  if (strict && !tapCost.skipped) assert.equal(tapCost.hardwareAdapter, true, 'STRICT_CAPABILITY=1 requires a hardware adapter for the tap cost pass')
  assert.deepEqual(tapCost.errors, [], `tap cost browser errors: ${tapCost.errors.join('; ')}`)
  if (!tapCost.skipped) assert.deepEqual(tapCost.validationErrors, [], `tap cost WebGPU errors: ${tapCost.validationErrors.join('; ')}`)
} finally {
  await browser.close()
}
