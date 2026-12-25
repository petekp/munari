// Live-bake stall probe — what a scene's live environment bake costs the
// page while a person moves the pointer over it.
//
// The law: AGENTS.md, "Never block a frame". A live bake may cost GPU time,
// but no call on the main thread may wait for the GPU to drain.
//
// The fault, 2026-12-18: traced on main dfb48c62 in an amd64 container on
// SwiftShader (Chrome 159, 4 CPUs), one `copyExternalImageToTexture` inside
// Marble Hand's reflection bake held the main thread for 1,622 ms, and a
// 1,394 ms WebGPU flush followed. The upload's source was the scene's room,
// a GPU-backed 2D canvas, which Chrome reads back behind every queued GPU
// frame (decisions.md #74). Knobs bakes its room from the same kind of canvas.
// Real pointer input wakes the rest clock for about 6 s, and the lab
// interactions gate failed twice on CI that day while Marble Hand was open.
//
// What it measures, per scene, over WAKE_MS of real pointer moves after the
// first bake: the page's animation frame intervals; Chrome's long animation
// frames; how long each pointer event of 16 ms or more waited before its
// handlers ran; the main-thread time of every `copyExternalImageToTexture`
// and `writeTexture`, with each canvas source's size and storage; and the
// bakes the scene made (the environment texture's `userData.generation`).
// It fails only when the setup did not hold: no frames, no bake in the
// window, or no WebGPU backend. MAX_UPLOAD_MS and MAX_FRAME_MS turn a
// reading into a limit.
//
// Environment: SCENES (marble-hand,knobs), WAKE_MS (6000), SETTLE_MS (3000),
// RUNS (1) page loads per scene, MAX_UPLOAD_MS and MAX_FRAME_MS (no limit),
// LIVE_BAKE_STALL_OUTPUT for summary.json, CHROME_PATH for the browser
// (findChrome.mjs).
//
// Ownership: the lab owns the scenes. This runner owns its Vite server and
// Chrome, wraps two GPUQueue methods in the page, and moves the mouse.
//
// Limits: headless Chrome draws at most 60 fps, so GPU time that fits in a frame
// is unseen. Event Timing does not report pointer moves, so input delays cover
// boundary events such as pointerover. A GPU-backed canvas defers its raster, so
// that cost shows in the upload.
// Compare runs of the same Chrome binary only. On Linux it measures SwiftShader.

import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { summarize } from '../capture-upload-stall/uploadStall.ts'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const readNumber = (name, fallback) => {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  assert.ok(Number.isFinite(value) && value >= 0, `${name} is a non-negative number`)
  return value
}
// The rest clock stays awake about 5 s after the last input and fades over 1 s (restClock.ts).
const WAKE_MS = readNumber('WAKE_MS', 6000)
const SETTLE_MS = readNumber('SETTLE_MS', 3000)
const RUNS = readNumber('RUNS', 1)
const SCENES = (process.env.SCENES || 'marble-hand,knobs').split(',').map((scene) => scene.trim()).filter(Boolean)
const MAX_UPLOAD_MS = readNumber('MAX_UPLOAD_MS', Infinity)
const MAX_FRAME_MS = readNumber('MAX_FRAME_MS', Infinity)
// Room for SwiftShader to load the hand and build every pipeline on the CPU.
const FIRST_BAKE_TIMEOUT_MS = 120_000
// 20 moves a second, the rate a slow hand sends on a 60 Hz display.
const MOVE_EVERY_MS = 50
const VIEWPORT = { width: 1280, height: 900, deviceScaleFactor: 1 }

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Runs in the page before its scripts.
const INSTALL = () => {
  const log = { measuring: false, frames: [], uploads: [], writes: [], drawing: {}, generations: [], loaf: [], inputDelays: [] }
  window.__liveBakeStall = log
  const tick = (t) => {
    if (log.measuring) {
      log.frames.push(t)
      const generation = window.__r3f?.get().scene?.environment?.userData?.generation
      if (Number.isFinite(generation)) log.generations.push(generation)
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  if ('PerformanceObserver' in window && PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')) {
    new PerformanceObserver((list) => {
      if (!log.measuring) return
      for (const entry of list.getEntries()) {
        log.loaf.push({ start: entry.startTime, ms: entry.duration, blockingMs: entry.blockingDuration, renderStart: entry.renderStart })
      }
    }).observe({ type: 'long-animation-frame' })
  }
  if ('PerformanceObserver' in window && PerformanceObserver.supportedEntryTypes?.includes('event')) {
    new PerformanceObserver((list) => {
      if (!log.measuring) return
      for (const entry of list.getEntries()) log.inputDelays.push(entry.processingStart - entry.startTime)
    }).observe({ type: 'event', durationThreshold: 16, buffered: false })
  }
  const canvasKeys = new WeakMap()
  const canvasKey = (canvas) => {
    let key = canvasKeys.get(canvas)
    if (key === undefined) {
      const context = canvas.getContext('2d')
      key = `canvas ${canvas.width}x${canvas.height} ${context?.getContextAttributes().willReadFrequently ? 'cpu' : 'gpu'}`
      canvasKeys.set(canvas, key)
    }
    return key
  }
  // The main-thread time of every 2D call that paints or reads pixels, by canvas.
  for (const name of ['clearRect', 'fillRect', 'fill', 'stroke', 'drawImage', 'getImageData', 'putImageData']) {
    const original = CanvasRenderingContext2D.prototype[name]
    CanvasRenderingContext2D.prototype[name] = function (...args) {
      if (!log.measuring) return original.apply(this, args)
      const start = performance.now()
      const result = original.apply(this, args)
      const entry = (log.drawing[canvasKey(this.canvas)] ??= { calls: 0, ms: 0 })
      entry.calls++
      entry.ms += performance.now() - start
      return result
    }
  }
  if (!('GPUQueue' in globalThis)) return
  const describe = (source) => {
    const image = source?.source
    if (image instanceof HTMLCanvasElement) {
      const context = image.getContext('2d')
      return {
        kind: 'canvas',
        width: image.width,
        height: image.height,
        storage: context ? (context.getContextAttributes().willReadFrequently ? 'cpu' : 'gpu') : 'other context',
      }
    }
    return { kind: image?.constructor?.name ?? 'unknown', width: image?.width ?? null, height: image?.height ?? null, storage: null }
  }
  const copy = GPUQueue.prototype.copyExternalImageToTexture
  GPUQueue.prototype.copyExternalImageToTexture = function (source, ...rest) {
    if (!log.measuring) return copy.call(this, source, ...rest)
    const start = performance.now()
    const result = copy.call(this, source, ...rest)
    log.uploads.push({ start, ms: performance.now() - start, ...describe(source) })
    return result
  }
  const write = GPUQueue.prototype.writeTexture
  GPUQueue.prototype.writeTexture = function (...args) {
    if (!log.measuring) return write.apply(this, args)
    const start = performance.now()
    const result = write.apply(this, args)
    const size = args[3]
    const width = Array.isArray(size) ? size[0] : size?.width
    const height = Array.isArray(size) ? size[1] : size?.height
    log.writes.push({ start, ms: performance.now() - start, width, height })
    return result
  }
}

function intervals(frames) {
  const out = []
  for (let index = 1; index < frames.length; index++) out.push(frames[index] - frames[index - 1])
  return out
}

function round(spread) {
  if (spread === null) return null
  const fixed = (value) => Math.round(value * 10) / 10
  return { n: spread.n, median: fixed(spread.median), p95: fixed(spread.p95), max: fixed(spread.max) }
}

async function measure(page, scene, run) {
  await page.waitForFunction(
    () => Number.isFinite(window.__r3f?.get().scene?.environment?.userData?.generation),
    { timeout: FIRST_BAKE_TIMEOUT_MS, polling: 100 },
  )
  const backend = await page.evaluate(() => window.__r3f?.get().gl?.backend?.isWebGPUBackend ? 'webgpu' : 'other')
  await sleep(SETTLE_MS)
  await page.evaluate(() => { window.__liveBakeStall.measuring = true })
  const started = Date.now()
  let step = 0
  while (Date.now() - started < WAKE_MS) {
    const angle = step++ * 0.35
    await page.mouse.move(VIEWPORT.width * (0.5 + 0.18 * Math.cos(angle)), VIEWPORT.height * (0.45 + 0.15 * Math.sin(angle)))
    await sleep(MOVE_EVERY_MS)
  }
  const log = await page.evaluate(() => {
    const record = window.__liveBakeStall
    record.measuring = false
    return { frames: record.frames, uploads: record.uploads, writes: record.writes, drawing: record.drawing, generations: record.generations, loaf: record.loaf, inputDelays: record.inputDelays }
  })
  const frameMs = intervals(log.frames)
  const seconds = (log.frames.at(-1) - log.frames[0]) / 1000
  const bakes = log.generations.length > 1 ? log.generations.at(-1) - log.generations[0] : 0
  const canvasUploads = log.uploads.filter((upload) => upload.kind === 'canvas')
  const bySource = {}
  for (const upload of log.uploads) {
    const key = `${upload.kind} ${upload.width}x${upload.height}${upload.storage ? ` ${upload.storage}` : ''}`
    ;(bySource[key] ??= []).push(upload.ms)
  }
  for (const entry of log.writes) {
    ;(bySource[`writeTexture ${entry.width}x${entry.height}`] ??= []).push(entry.ms)
  }
  const perSecond = (ms) => Math.round((ms / seconds) * 100) / 100
  return {
    scene,
    run,
    backend,
    seconds: Math.round(seconds * 10) / 10,
    frames: log.frames.length,
    framesPerSecond: Math.round((log.frames.length / seconds) * 10) / 10,
    bakes,
    bakesPerSecond: Math.round((bakes / seconds) * 10) / 10,
    frameMs: round(summarize(frameMs)),
    framesOver100Ms: frameMs.filter((ms) => ms > 100).length,
    longAnimationFrames: round(summarize(log.loaf.map((entry) => entry.ms))),
    longAnimationFrameBlockingMs: round(summarize(log.loaf.map((entry) => entry.blockingMs))),
    inputDelayMs: round(summarize(log.inputDelays)),
    uploads: Object.fromEntries(Object.entries(bySource).map(([key, values]) => [key, round(summarize(values))])),
    canvasUploadMs: round(summarize(canvasUploads.map((upload) => upload.ms))),
    writeTextureMs: round(summarize(log.writes.map((entry) => entry.ms))),
    uploadMsPerSecond: Object.fromEntries(Object.entries(bySource).map(([key, values]) => [key, perSecond(values.reduce((sum, ms) => sum + ms, 0))])),
    drawingMsPerSecond: Object.fromEntries(Object.entries(log.drawing).map(([key, entry]) => [key, perSecond(entry.ms)])),
  }
}

const chromePath = findChrome()
if (!chromePath) throw new Error('live-bake-stall: no Chrome found (set CHROME_PATH)')
let server
let browser
const results = []
const problems = []
try {
  server = await createServer({ root: path.join(repoRoot, 'apps', 'lab'), logLevel: 'warn', server: { host: '127.0.0.1', port: 0 } })
  await server.listen()
  const port = server.httpServer.address().port
  browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
  })
  console.log(`live-bake-stall: ${await browser.version()} at ${chromePath}`)
  for (const scene of SCENES) {
    for (let run = 1; run <= RUNS; run++) {
      const label = `${scene} run ${run}`
      const page = await browser.newPage()
      await page.setViewport(VIEWPORT)
      page.on('pageerror', (error) => problems.push(`${label}: ${error}`))
      await page.evaluateOnNewDocument(INSTALL)
      await page.goto(`http://127.0.0.1:${port}/?scene=${scene}&framed`, { waitUntil: 'load', timeout: FIRST_BAKE_TIMEOUT_MS })
      const result = await measure(page, scene, run)
      await page.close()
      results.push(result)
      console.log(`live-bake-stall: ${JSON.stringify(result)}`)
      if (result.backend !== 'webgpu') problems.push(`${label}: the scene drew on ${result.backend}, not WebGPU`)
      if (result.frames < 2) problems.push(`${label}: ${result.frames} frames in the window`)
      if (result.bakes < 1) problems.push(`${label}: no bake in ${WAKE_MS} ms of pointer moves`)
      if ((result.canvasUploadMs?.max ?? 0) > MAX_UPLOAD_MS) problems.push(`${label}: a canvas upload held the main thread ${result.canvasUploadMs.max} ms, limit ${MAX_UPLOAD_MS}`)
      if ((result.frameMs?.max ?? 0) > MAX_FRAME_MS) problems.push(`${label}: a frame interval of ${result.frameMs.max} ms, limit ${MAX_FRAME_MS}`)
    }
  }
} finally {
  await browser?.close()
  await server?.close()
}
if (process.env.LIVE_BAKE_STALL_OUTPUT) await writeFile(process.env.LIVE_BAKE_STALL_OUTPUT, JSON.stringify({ chromePath, results, problems }, null, 2))
if (problems.length > 0) {
  for (const problem of problems) console.error(`FAIL ${problem}`)
  process.exit(1)
}
console.log('PASS')
