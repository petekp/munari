// capture-upload-stall — what each upload of a capture canvas into a WebGPU
// texture costs the page, with capture canvases forced to GPU or to CPU storage.
//
// The law: decisions.md #74 gives capture canvases CPU storage
// (`willReadFrequently`) on a software adapter, because Chrome uploads a
// GPU-backed 2D canvas by reading it back behind the GPU frames still queued.
// That choice is only as good as its measured cost, so this probe measures it:
// per upload, the main-thread ms of each `copyExternalImageToTexture` call whose
// source is a capture canvas, and the longest page frame interval around it
// (uploadStall.ts). Both storages run as arms in one browser, interleaved by
// page load, and every timed upload's canvas must report its arm's
// `willReadFrequently` from `getContextAttributes()`, or the run fails.
//
// The fault: #74 cites 299–564 ms per Genie upload on a hosted SwiftShader
// runner (Chrome 155, 2026-10-09) against 0–6 ms from CPU storage, and 0.1 ms
// (GPU) against 3 ms (CPU) for a 1200x800 canvas on an M4 Max. The method was
// not recorded and no committed probe reproduced either number (PR #112).
//
// What it drives: the lab's Genie scene, minimizing and restoring each of its
// four windows in turn, so the uploads are the scene's own, made while the
// scene renders a flight. Once per flight, about 100 ms after the press, it also
// draws a 1200x800 capture canvas (made by the library's `captureContext`) and
// uploads it in the next frame on the Genie renderer's device.
//
// Environment: LOADS (2) page loads per arm, CYCLES (2) rounds of eight
// flights per load, DPR (2), ENGINE (html-in-canvas or snapdom; unset takes
// the page's default and records it), MIN_UPLOADS (30) per canvas size per
// arm (2 loads of 2 rounds give 32 uploads of the 1200x800 canvas and, on an
// M2 at DPR 2, at least 40 of each Genie canvas), FAULT=arm-ignored (leaves storage to the adapter; the run must fail),
// CAPTURE_UPLOAD_STALL_OUTPUT for summary.json.
//
// Limits: headless Chrome at a 1280x860 viewport, the Vite development build,
// lamp presses rather than drags. Upload timing belongs to this machine's GPU,
// driver and Chrome; the adapter and Chrome version are recorded. It times the
// call on the page's main thread and reads frame intervals; GPU-process time
// that delays no frame is not seen.
//
// Ownership: run.mjs drives the page and records frames and uploads in it;
// uploadStall.ts does the arithmetic and the checks; sourcePatches.mjs holds
// the served edits.
//
// Compare runs of the same Chrome binary only. On Linux it measures the software
// adapter.

import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createServer } from 'vite'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { frameGapAround, sampleProblems, sizeOf, storageProblems, summarize } from './uploadStall.ts'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const OUTPUT = path.resolve(process.env.CAPTURE_UPLOAD_STALL_OUTPUT ?? path.join(tmpdir(), 'munari-capture-upload-stall'))
const LOADS = Number(process.env.LOADS ?? 2)
const CYCLES = Number(process.env.CYCLES ?? 2)
const DPR = Number(process.env.DPR ?? 2)
const ENGINE = process.env.ENGINE ?? null
const MIN_UPLOADS = Number(process.env.MIN_UPLOADS ?? 30)
const FAULT = process.env.FAULT ?? null
assert.ok(Number.isInteger(LOADS) && LOADS > 0 && Number.isInteger(CYCLES) && CYCLES > 0, 'LOADS and CYCLES are positive integers')
assert.ok(FAULT === null || FAULT === 'arm-ignored', 'FAULT: arm-ignored')
assert.ok(ENGINE === null || ENGINE === 'html-in-canvas' || ENGINE === 'snapdom', 'ENGINE: html-in-canvas or snapdom')

const SYNTHETIC = { width: 1200, height: 800 }
const VIEWPORT = { width: 1280, height: 860, deviceScaleFactor: DPR }
const WINDOWS = ['cerchio', 'quadrato', 'scheda', 'triangolo']
// The longest SwiftShader flight on an M2 took 12.7 s (2026-12-10); a hosted
// runner's software rendering may be several times slower.
const LAND_DEADLINE_MS = 60_000
// Past the landing, so an upload's two frame intervals and any late upload are recorded.
const TAIL_MS = 600

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Runs in the page before its scripts. The served captureMemory.ts reads
// __captureMemoryArm and adds every canvas it hands a context to __captureCanvases.
const INSTALL = (arm) => {
  window.__captureMemoryArm = arm
  window.__captureCanvases = new WeakSet()
  const log = { measuring: false, measured: [], flight: null, frames: [], uploads: [], otherUploads: 0, canvases: new WeakMap(), adapter: null }
  window.__stall = log
  const tick = (t) => {
    log.frames.push(t)
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  if (!('GPU' in globalThis)) return
  const requestAdapter = GPU.prototype.requestAdapter
  GPU.prototype.requestAdapter = async function (...args) {
    const adapter = await requestAdapter.apply(this, args)
    if (adapter && !log.adapter) {
      const info = adapter.info
      log.adapter = { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description, isFallbackAdapter: info.isFallbackAdapter ?? null }
    }
    return adapter
  }
  const copy = GPUQueue.prototype.copyExternalImageToTexture
  let nextCanvas = 0
  GPUQueue.prototype.copyExternalImageToTexture = function (source, ...rest) {
    const canvas = source?.source
    const timed = log.measuring && canvas instanceof HTMLCanvasElement && window.__captureCanvases.has(canvas)
    if (!timed) {
      if (log.measuring) log.otherUploads += 1
      return copy.call(this, source, ...rest)
    }
    const start = performance.now()
    const result = copy.call(this, source, ...rest)
    const ms = performance.now() - start
    if (!log.canvases.has(canvas)) log.canvases.set(canvas, nextCanvas++)
    log.uploads.push({
      start,
      ms,
      width: canvas.width,
      height: canvas.height,
      willReadFrequently: canvas.getContext('2d')?.getContextAttributes().willReadFrequently ?? null,
      synthetic: canvas.dataset.stall === 'synthetic',
      canvas: log.canvases.get(canvas),
      flight: log.flight,
    })
    return result
  }
}

// The 1200x800 capture canvas, drawn in one frame and uploaded in the next,
// as a capture paints and the renderer uploads it a frame later.
const INSTALL_SYNTHETIC = ({ width, height }) => {
  const renderer = window.__stallRenderer
  const device = renderer?.backend?.device
  if (!renderer?.backend?.isWebGPUBackend || !device) throw new Error('the Genie renderer did not start on WebGPU')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.dataset.stall = 'synthetic'
  const context = window.__captureContext?.(canvas)
  if (!context) throw new Error('captureContext gave the 1200x800 canvas no context')
  const texture = device.createTexture({ size: [width, height], format: 'rgba8unorm', usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT })
  let drawn = 0
  window.__stallUploadSynthetic = () =>
    new Promise((resolve) =>
      requestAnimationFrame(() => {
        drawn += 1
        context.fillStyle = `hsl(${(drawn * 47) % 360} 60% 50%)`
        context.fillRect(0, 0, width, height)
        context.fillStyle = '#fff'
        context.font = '48px sans-serif'
        context.fillText(`upload ${drawn}`, 40, 100)
        requestAnimationFrame(() => {
          device.queue.copyExternalImageToTexture({ source: canvas }, { texture }, [width, height])
          const upload = window.__stall.uploads.at(-1)
          const submitted = performance.now()
          device.queue.onSubmittedWorkDone().then(() => {
            if (upload?.synthetic) upload.queueDoneMs = performance.now() - submitted
          })
          resolve()
        })
      }),
    )
}

async function lampPoint(page, win) {
  return page.evaluate((w) => {
    const lamp = document.querySelector(`.gen-slot[data-win="${w}"] .gen-lamp[data-role="minimize"]`)
    if (!lamp) return null
    const r = lamp.getBoundingClientRect()
    const x = r.x + r.width / 2
    const y = r.y + r.height / 2
    return lamp.contains(document.elementFromPoint(x, y)) ? { x, y } : null
  }, win)
}

async function pressableLamp(page, win) {
  const point = await lampPoint(page, win)
  if (point) return point
  await page.$eval(`.gen-slot[data-win="${win}"]`, (el) => {
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 9 }))
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 9 }))
  })
  await sleep(1200)
  const raised = await lampPoint(page, win)
  assert.ok(raised, `the minimize lamp of ${win} stays covered after raising it`)
  return raised
}

async function tilePoint(page, win) {
  return page.$eval(`.gen-tile[data-win="${win}"]`, (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })
}

const landed = (kind, win) =>
  kind === 'minimize'
    ? `document.querySelector('.gen-tile[data-win="${win}"]')?.dataset.filled === 'true'`
    : `document.querySelector('.gen-tile[data-win="${win}"]')?.dataset.filled === 'false' && !document.querySelector('.gen-slot[data-win="${win}"]')?.dataset.away`

async function fly(page, kind, win) {
  const point = kind === 'minimize' ? await pressableLamp(page, win) : await tilePoint(page, win)
  await page.mouse.move(point.x, point.y, { steps: 4 })
  await sleep(300)
  await page.evaluate((flight) => {
    window.__stall.flight = flight
  }, `${kind}:${win}`)
  const pressAt = await page.evaluate(() => performance.now())
  await page.mouse.down()
  await sleep(30)
  await page.mouse.up()
  await sleep(70)
  await page.evaluate(() => window.__stallUploadSynthetic())
  await page.waitForFunction(landed(kind, win), { timeout: LAND_DEADLINE_MS })
  const landedAt = await page.evaluate(() => performance.now())
  await sleep(TAIL_MS)
  await page.evaluate(() => {
    window.__stall.flight = null
  })
  return landedAt - pressAt
}

async function measureLoad(browser, base, arm) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  try {
    await page.setViewport(VIEWPORT)
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }])
    await page.evaluateOnNewDocument(INSTALL, arm)
    await page.goto(base + (ENGINE === 'snapdom' ? '&capture=snapdom' : ''), { waitUntil: 'load' })
    await page.waitForFunction(
      () =>
        document.fonts.status === 'loaded' &&
        window.__stallRenderer &&
        window.__munari?.stats().filter((s) => s.label.startsWith('genie-') && s.paints > 0).length === 4 &&
        document.querySelector('.gen-page')?.getAttribute('data-genie-prewarm') !== 'building',
      { timeout: 60_000 },
    )
    await sleep(1500)
    await page.evaluate(INSTALL_SYNTHETIC, SYNTHETIC)
    const engine = await page.evaluate(() => window.__munari.engine())
    if (ENGINE) assert.equal(engine, ENGINE, 'the page installed a different capture engine')
    await page.evaluate(() => {
      window.__stall.measuring = true
      window.__stall.measured.push(performance.now())
    })
    const started = Date.now()
    const flightMs = []
    for (let cycle = 0; cycle < CYCLES; cycle++) {
      for (const win of WINDOWS) {
        flightMs.push(await fly(page, 'minimize', win))
        flightMs.push(await fly(page, 'restore', win))
      }
    }
    await sleep(TAIL_MS)
    const log = await page.evaluate(() => {
      const { frames, uploads, otherUploads, adapter, measured } = window.__stall
      window.__stall.measuring = false
      measured.push(performance.now())
      const [from, to] = measured
      const during = frames.filter((t) => t >= from && t <= to)
      return { frames, frameIntervals: during.slice(1).map((t, i) => t - during[i]), uploads, otherUploads, adapter, ua: navigator.userAgent }
    })
    assert.deepEqual(errors, [], 'page errors during the flights')
    return { arm, engine, seconds: (Date.now() - started) / 1000, flightMs, ...log }
  } finally {
    await page.close()
  }
}

const round = (value) => Math.round(value * 100) / 100
const spread = (values) => {
  const s = summarize(values)
  return s && { n: s.n, median: round(s.median), p95: round(s.p95), max: round(s.max) }
}

let server
let browser
const deadline = setTimeout(() => {
  console.error('capture-upload-stall: hard 60 min deadline hit')
  process.exit(1)
}, 60 * 60_000)
try {
  await mkdir(OUTPUT, { recursive: true })
  server = await createServer({
    root: path.join(ROOT, 'apps/lab'),
    plugins: [sourcePatchPlugin('capture-upload-stall', sourcePatches, () => ({ fault: FAULT }))],
    cacheDir: path.join(OUTPUT, '.vite'),
    server: { host: '127.0.0.1', port: 0, fs: { allow: [ROOT] } },
    logLevel: 'warn',
  })
  await server.listen()
  const base = `http://127.0.0.1:${server.httpServer.address().port}/?scene=genie&framed`
  browser = await launchChrome({
    executablePath: requireChrome(),
    headless: true,
    args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  })
  const chrome = await browser.version()
  const loads = []
  for (let load = 0; load < LOADS; load++) {
    for (const arm of load % 2 === 0 ? ['cpu', 'gpu'] : ['gpu', 'cpu']) {
      const reading = await measureLoad(browser, base, arm)
      const missing = reading.uploads.filter((upload) => frameGapAround(reading.frames, upload.start) === null).length
      assert.equal(missing, 0, `${arm} load ${load}: ${missing} uploads have no frame interval around them`)
      console.log(JSON.stringify({ arm, load, engine: reading.engine, seconds: round(reading.seconds), uploads: reading.uploads.length, otherUploads: reading.otherUploads }))
      loads.push({ load, ...reading })
    }
  }
  const adapters = [...new Set(loads.map((l) => JSON.stringify(l.adapter)))]
  const engines = [...new Set(loads.map((l) => l.engine))]
  const uploadsOf = (arm) => loads.filter((l) => l.arm === arm).flatMap((l) => l.uploads.map((u) => ({ ...u, gap: frameGapAround(l.frames, u.start) })))
  const sizes = [...new Set(loads.flatMap((l) => l.uploads.map(sizeOf)))].sort()
  const rows = []
  for (const arm of ['cpu', 'gpu']) {
    const uploads = uploadsOf(arm)
    for (const size of sizes) {
      const at = uploads.filter((u) => sizeOf(u) === size)
      if (at.length === 0) continue
      const queueDone = at.flatMap((u) => (u.queueDoneMs === undefined ? [] : [u.queueDoneMs]))
      rows.push({ arm, size, synthetic: at[0].synthetic, canvases: new Set(at.map((u) => u.canvas)).size, ms: spread(at.map((u) => u.ms)), frameGap: spread(at.map((u) => u.gap)), queueDoneMs: spread(queueDone) })
    }
  }
  const baselines = ['cpu', 'gpu'].map((arm) => {
    const of = loads.filter((l) => l.arm === arm)
    return { arm, frameInterval: spread(of.flatMap((l) => l.frameIntervals)), flightMs: spread(of.flatMap((l) => l.flightMs)) }
  })
  for (const baseline of baselines) console.log(JSON.stringify(baseline))
  for (const row of rows) console.log(JSON.stringify(row))
  const genieSizes = [...new Set(loads.flatMap((l) => l.uploads.filter((u) => !u.synthetic).map(sizeOf)))]
  const problems = [
    ...(adapters.length === 1 ? [] : [`the loads saw different adapters: ${adapters.join(' / ')}`]),
    ...(genieSizes.length > 0 ? [] : ['no Genie capture canvas upload was timed']),
    ...['cpu', 'gpu'].flatMap((arm) => [...storageProblems(arm, uploadsOf(arm)), ...sampleProblems(arm, uploadsOf(arm), sizes, MIN_UPLOADS)]),
  ]
  const summary = { chrome, adapter: loads[0]?.adapter, engines, dpr: DPR, loadsPerArm: LOADS, cycles: CYCLES, fault: FAULT, genieSizes, rows, baselines, problems, loads: loads.map(({ frames, frameIntervals, ...rest }) => ({ ...rest, frames: frames.length, frameIntervals: frameIntervals.length })) }
  await writeFile(path.join(OUTPUT, 'summary.json'), JSON.stringify(summary, null, 2))
  console.log(`capture-upload-stall: ${chrome}, adapter ${adapters.join(' / ')}, engine ${engines.join(',')}, DPR ${DPR}; summary at ${path.join(OUTPUT, 'summary.json')}`)
  assert.deepEqual(problems, [], 'the run cannot answer the question')
} catch (error) {
  console.error('capture-upload-stall FAILED:', error)
  process.exitCode = 1
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}
