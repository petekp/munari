// Environment consumers in place — each scene that bakes an environment,
// loaded cold from two checkouts in alternating order, so a change to the
// shared bake is measured where pages pay for it.
//
// Each load records blocking pipeline builds (`createRenderPipeline`, which
// stops the main thread until the driver returns) and background ones
// (`createRenderPipelineAsync`) from navigation to the end of the settle,
// then blocking builds again in each window, the bytes of GPU textures still
// alive after the settle, and frames and main-thread time over a 5 s window
// with the pointer circling and a 5 s window at rest. Textures count every
// `createTexture` less `destroy`, so they include what three's own counter
// misses, such as cube targets, and exclude the canvas's own swap-chain
// textures.
//
// A local probe, not a gate: headless Chrome on one machine, a few rounds,
// and scenes whose animations differ run to run. The summary prints each
// round's value per arm, and the mean paired difference only as a
// direction; it claims no interval.
//
// Usage: BASE=<checkout> OUT=<dir> [ROUNDS=3] [SCENES=knobs,lamp] node instruments/environment-bake/scenes.mjs
// BASE needs its own node_modules (an APFS clone of this checkout's works);
// its lab is served by its own Vite config.

import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createServer } from 'vite'
import { repoRoot, sleep } from '../idle-render/probeConfig.mjs'
import { launch, mainThread, pageInit, readAll, totalFrames } from '../idle-render/pageProbe.mjs'

const OUT = process.env.OUT
const BASE = process.env.BASE
if (!OUT || !BASE) throw new Error('environment scenes: set OUT to an output folder and BASE to the checkout to compare against')
const ROUNDS = Number(process.env.ROUNDS ?? 3)
const SETTLE_MS = 6000
const WINDOW_MS = 5000
const REST_SETTLE_MS = 8000
const VIEWPORT = { width: 1440, height: 900, deviceScaleFactor: 2 }

const ALL_SCENES = ['workspace', 'knobs', 'marble-hand', 'light', 'lamp', 'polymer-prototype', 'cutaway-prototype', 'material-finishes']
const SCENES = process.env.SCENES ? process.env.SCENES.split(',') : ALL_SCENES

// Installed in every frame before it loads. Bytes per texel by format; a
// format missing here is counted at 4 and named in `unknownFormats`.
function counters() {
  const BYTES = {
    r8unorm: 1, r8snorm: 1, r8uint: 1, r8sint: 1, rg8unorm: 2, r16float: 2, r16uint: 2, r16sint: 2,
    rgba8unorm: 4, 'rgba8unorm-srgb': 4, bgra8unorm: 4, 'bgra8unorm-srgb': 4, rgba8snorm: 4, rgba8uint: 4,
    rg16float: 4, r32float: 4, r32uint: 4, r32sint: 4, rgb10a2unorm: 4, rg11b10ufloat: 4, rgb9e5ufloat: 4,
    rgba16float: 8, rgba16uint: 8, rg32float: 8, rgba32float: 16, rgba32uint: 16,
    depth16unorm: 2, depth24plus: 4, 'depth24plus-stencil8': 4, depth32float: 4, 'depth32float-stencil8': 5, stencil8: 1,
  }
  const state = { syncPipelines: 0, syncPipelineMs: 0, longestSyncPipelineMs: 0, asyncPipelines: 0, liveBytes: 0, unknownFormats: [] }
  window.__envScenes = state
  if (!('GPUDevice' in globalThis)) return
  const createPipeline = GPUDevice.prototype.createRenderPipeline
  GPUDevice.prototype.createRenderPipeline = function (descriptor) {
    const start = performance.now()
    try {
      return createPipeline.call(this, descriptor)
    } finally {
      const ms = performance.now() - start
      state.syncPipelines++
      state.syncPipelineMs += ms
      state.longestSyncPipelineMs = Math.max(state.longestSyncPipelineMs, ms)
    }
  }
  const createPipelineAsync = GPUDevice.prototype.createRenderPipelineAsync
  GPUDevice.prototype.createRenderPipelineAsync = function (descriptor) {
    state.asyncPipelines++
    return createPipelineAsync.call(this, descriptor)
  }
  const sizes = new WeakMap()
  const createTexture = GPUDevice.prototype.createTexture
  GPUDevice.prototype.createTexture = function (descriptor) {
    const texture = createTexture.call(this, descriptor)
    const size = descriptor.size
    const [width, height = 1, layers = 1] = Array.isArray(size) ? size : [size.width, size.height ?? 1, size.depthOrArrayLayers ?? 1]
    const perTexel = BYTES[descriptor.format]
    if (perTexel === undefined && !state.unknownFormats.includes(descriptor.format)) state.unknownFormats.push(descriptor.format)
    let bytes = 0
    for (let level = 0; level < (descriptor.mipLevelCount ?? 1); level++) {
      const depth = descriptor.dimension === '3d' ? Math.max(1, layers >> level) : layers
      bytes += Math.max(1, width >> level) * Math.max(1, height >> level) * depth * (perTexel ?? 4)
    }
    bytes *= descriptor.sampleCount ?? 1
    sizes.set(texture, bytes)
    state.liveBytes += bytes
    return texture
  }
  const destroy = GPUTexture.prototype.destroy
  GPUTexture.prototype.destroy = function () {
    const bytes = sizes.get(this)
    if (bytes !== undefined) {
      state.liveBytes -= bytes
      sizes.delete(this)
    }
    return destroy.call(this)
  }
}

async function readCounters(page) {
  const readings = await Promise.all(page.frames().map((frame) => frame.evaluate(() => window.__envScenes ?? null).catch(() => null)))
  const present = readings.filter(Boolean)
  return {
    syncPipelines: present.reduce((sum, r) => sum + r.syncPipelines, 0),
    syncPipelineMs: present.reduce((sum, r) => sum + r.syncPipelineMs, 0),
    longestSyncPipelineMs: Math.max(0, ...present.map((r) => r.longestSyncPipelineMs)),
    asyncPipelines: present.reduce((sum, r) => sum + r.asyncPipelines, 0),
    liveBytes: present.reduce((sum, r) => sum + r.liveBytes, 0),
    unknownFormats: [...new Set(present.flatMap((r) => r.unknownFormats))],
  }
}

async function frameReading(page) {
  const all = await readAll(page)
  return totalFrames(all)
}

async function measureWindow(page, session, circling) {
  const before = { frames: await frameReading(page), main: await mainThread(session), counters: await readCounters(page), at: Date.now() }
  const end = Date.now() + WINDOW_MS
  let step = 0
  while (Date.now() < end) {
    if (circling) {
      const angle = step / 12
      await page.mouse.move(VIEWPORT.width / 2 + 380 * Math.cos(angle), VIEWPORT.height / 2 + 260 * Math.sin(angle))
      step++
    }
    await sleep(8)
  }
  const after = { frames: await frameReading(page), main: await mainThread(session), counters: await readCounters(page), at: Date.now() }
  const seconds = (after.at - before.at) / 1000
  return {
    fps: Number(((after.frames - before.frames) / seconds).toFixed(1)),
    mainMsPerS: Math.round(((after.main.task - before.main.task) / seconds) * 1000),
    syncPipelines: after.counters.syncPipelines - before.counters.syncPipelines,
  }
}

async function startLab(checkout) {
  const labRoot = path.join(checkout, 'apps', 'lab')
  const server = await createServer({
    root: labRoot,
    configFile: path.join(labRoot, 'vite.config.ts'),
    cacheDir: path.join(OUT, '.vite-' + path.basename(checkout)),
    logLevel: 'warn',
    server: { host: '127.0.0.1', port: 0, fs: { allow: [checkout] } },
  })
  await server.listen()
  return { server, url: 'http://127.0.0.1:' + server.httpServer.address().port }
}

async function loadOnce(browser, url, scene) {
  const context = await browser.createBrowserContext()
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)))
    await page.setViewport(VIEWPORT)
    await page.evaluateOnNewDocument(counters)
    await page.evaluateOnNewDocument(pageInit, 'authored', false, false)
    const session = await page.createCDPSession()
    await session.send('Performance.enable')
    await page.goto(`${url}/?scene=${scene}&framed`, { waitUntil: 'load', timeout: 60_000 })
    await sleep(SETTLE_MS)
    const loaded = await readCounters(page)
    const active = await measureWindow(page, session, true)
    await sleep(REST_SETTLE_MS)
    const rest = await measureWindow(page, session, false)
    return {
      load: { syncPipelines: loaded.syncPipelines, syncPipelineMs: Math.round(loaded.syncPipelineMs), longestSyncPipelineMs: Math.round(loaded.longestSyncPipelineMs), asyncPipelines: loaded.asyncPipelines, textureMiB: Number((loaded.liveBytes / 2 ** 20).toFixed(2)), unknownFormats: loaded.unknownFormats },
      active,
      rest,
      errors: errors.slice(0, 5),
    }
  } finally {
    await context.close()
  }
}

await mkdir(OUT, { recursive: true })
const rowsFile = path.join(OUT, 'scenes.jsonl')
const arms = [
  { id: 'base', lab: await startLab(path.resolve(BASE)) },
  { id: 'branch', lab: await startLab(repoRoot) },
]
const browser = await launch()
const rows = []
try {
  for (let round = 0; round < ROUNDS; round++) {
    for (const scene of SCENES) {
      const order = round % 2 === 0 ? arms : [...arms].reverse()
      for (const arm of order) {
        let row
        try {
          row = { round, scene, arm: arm.id, ...(await loadOnce(browser, arm.lab.url, scene)) }
        } catch (error) {
          row = { round, scene, arm: arm.id, failed: String(error).slice(0, 300) }
        }
        rows.push(row)
        await appendFile(rowsFile, JSON.stringify(row) + '\n')
        console.log(JSON.stringify(row))
      }
    }
  }
} finally {
  await browser.close()
  for (const arm of arms) await arm.lab.server.close()
}

const METRICS = [
  ['load blocking builds', (row) => row.load.syncPipelines],
  ['load blocking ms', (row) => row.load.syncPipelineMs],
  ['textures MiB', (row) => row.load.textureMiB],
  ['active blocking builds', (row) => row.active.syncPipelines],
  ['active fps', (row) => row.active.fps],
  ['active main ms/s', (row) => row.active.mainMsPerS],
  ['rest fps', (row) => row.rest.fps],
  ['rest main ms/s', (row) => row.rest.mainMsPerS],
]
const lines = []
for (const scene of SCENES) {
  lines.push(`## ${scene}`)
  const of = (arm) => rows.filter((row) => row.scene === scene && row.arm === arm && !row.failed).sort((a, b) => a.round - b.round)
  const base = of('base')
  const branch = of('branch')
  const failed = rows.filter((row) => row.scene === scene && row.failed).length
  if (failed) lines.push(`${failed} load(s) failed`)
  for (const [name, read] of METRICS) {
    const pairs = base.map((row) => [row, branch.find((other) => other.round === row.round)]).filter(([, other]) => other)
    const diff = pairs.length ? pairs.reduce((sum, [a, b]) => sum + (read(b) - read(a)), 0) / pairs.length : Number.NaN
    lines.push(`${name}: base ${base.map(read).join(' ')} | branch ${branch.map(read).join(' ')} | mean paired change ${Number.isNaN(diff) ? 'n/a' : diff.toFixed(1)}`)
  }
}
await writeFile(path.join(OUT, 'summary.md'), lines.join('\n') + '\n')
console.log(lines.join('\n'))
process.exit(0)
