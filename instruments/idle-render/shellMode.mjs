// Shell mode — what the site bar's 3D wordmark costs a demo shown beneath it.
//
// The wordmark (components/wordmark/wordmarkScene.ts) loads three.js on
// demand and draws with its own WebGL context in the shell's document, beside
// the demo's own context in a same-origin frame. The two documents share one
// renderer process and so one main thread. The wordmark morphs while its rest
// clock is active and until a morph or spring has settled (decisions.md #88).
// The bar's clock starts at rest (SceneNav passes `start="rest"`), and wakes
// on trusted pointer, wheel and key input anywhere in the shell's window;
// input inside the demo's frame does not reach it. So the load phase below
// sends no input, and the wordmark should draw once and hold still.
//
// Each round loads `/?scene=<demo>` once per variant, in an order rotated by
// round, each in a new browser context at 1440x900 and device scale 2. The
// `3d` variant is the shipped code; `static` keeps the wordmark's SVG and
// never imports the scene (a served patch of MunariLogo.tsx,
// sourcePatches.mjs). Each load records:
// - load: when the opening cover lifted, the demo's first presented frame,
//   the wordmark's first drawn frame, the WebGL and WebGPU contexts created
//   in each document, and main-thread task time and GPU-process CPU time from
//   navigation until LOAD_MS after it;
// - bar-and-demo: a trusted mouse move over the bar each second keeps the
//   wordmark awake while the rest of the second sweeps the pointer across the
//   demo, for WINDOW_MS;
// - demo: REST_MS without input, so the wordmark rests, then the same demo
//   sweep with no move over the bar, for WINDOW_MS. Here the variants should
//   match; a gap is noise or a wordmark that failed to rest.
// In both windows a frame-cadence loop in the demo's frame records the
// interval between its animation frames. It counts only skipped 60 Hz ticks,
// not lateness within a frame, and no deliberate fault has shown that it
// fires in headless Chrome. The window also counts the
// demo's presented frames (getCurrentTexture), the wordmark's animation-frame
// callbacks, main-thread task time, and CPU time of the GPU and renderer
// processes. Each `3d` row's paired difference from `static` in the same
// round, with a 95% t interval over rounds, is the wordmark's cost.
// SERVE=build builds the lab for production with the same patches and serves
// it with Vite's preview server; the default dev server adds unbundled module
// requests to every load time.

import { labRoot, ROUNDS, WINDOW_MS, HEADLESS, sleep, only } from './probeConfig.mjs'
import { transformed, startServer, startBuiltServer } from './idleModeTransform.mjs'
import { readAll, launch, pageInit, processCpu, mainThread } from './pageProbe.mjs'
import { pairedDifferences } from './pairedDifferences.mjs'

// From navigation to the end of the load phase. Before the bar's clock
// started at rest, the wordmark finished its first morph within about 3 s
// on m2.
const LOAD_MS = 6000
// The rest clock rests 5 s after the last input and fades over 1 s (restClock.ts).
const REST_MS = 7000
// An interval longer than this many 60 Hz frames is a frame the demo missed.
const MISSED_FRAME_FACTOR = 1.5
const FRAME_MS = 1000 / 60
const SWEEP_STEP_MS = 16

const VARIANTS = only('VARIANTS', [{ id: '3d' }, { id: 'static' }])
const DEMOS = only('DEMOS', ['genie', 'knobs', 'plume'])
const METRICS = [
  'coverLiftMs', 'demoFirstFrameMs', 'loadMainTaskMs', 'loadGpuProcessMs', 'contexts',
  'barDemoMissedPerSecond', 'barDemoIntervalP95Ms', 'barDemoPresentsPerSecond', 'barMainTaskMsPerSecond', 'barGpuProcessMsPerSecond', 'barRendererMsPerSecond',
  'demoMissedPerSecond', 'demoIntervalP95Ms', 'demoPresentsPerSecond', 'demoMainTaskMsPerSecond', 'demoGpuProcessMsPerSecond', 'demoRendererMsPerSecond',
]

function shellInit(variant) {
  globalThis.__idleShellWordmark = variant
  const epoch = () => performance.timeOrigin + performance.now()
  const contexts = []
  const seen = new WeakSet()
  const presents = []
  for (const proto of [HTMLCanvasElement.prototype, globalThis.OffscreenCanvas?.prototype].filter(Boolean)) {
    const getContext = proto.getContext
    proto.getContext = function (kind, ...rest) {
      const context = getContext.call(this, kind, ...rest)
      if (context && /^(webgl|webgl2|webgpu)$/.test(kind) && !seen.has(this)) {
        seen.add(this)
        contexts.push({ kind, at: epoch(), canvas: this })
      }
      return context
    }
  }
  if ('GPUCanvasContext' in globalThis) {
    const current = GPUCanvasContext.prototype.getCurrentTexture
    GPUCanvasContext.prototype.getCurrentTexture = function () {
      if (presents.length < 100_000) presents.push(epoch())
      return current.call(this)
    }
  }
  const cadence = { running: false, intervals: [], last: 0 }
  const tick = (now) => {
    if (!cadence.running) return
    if (cadence.last) cadence.intervals.push(now - cadence.last)
    cadence.last = now
    requestAnimationFrame(tick)
  }
  window.__shell = {
    epoch,
    contexts: () => contexts.map(({ kind, at, canvas }) => ({ kind, at, connected: canvas.isConnected ?? true })),
    presents: () => presents.slice(),
    startCadence() {
      cadence.running = true
      cadence.intervals = []
      cadence.last = 0
      requestAnimationFrame(tick)
    },
    stopCadence() {
      cadence.running = false
      return cadence.intervals.slice()
    },
  }
  if (window === window.top) {
    const marks = { coverLift: null, wordmarkReady: null }
    window.__shell.marks = marks
    new MutationObserver(() => {
      if (marks.coverLift === null && document.documentElement && !document.documentElement.hasAttribute('data-opening') && document.querySelector('.site-frame')) marks.coverLift = epoch()
      if (marks.wordmarkReady === null && document.querySelector('.munari-logo[data-ready]')) marks.wordmarkReady = epoch()
    }).observe(document, { subtree: true, attributes: true, childList: true, attributeFilter: ['data-opening', 'data-ready'] })
  }
}

const demoFrame = (page) => page.frames().find((frame) => frame !== page.mainFrame() && frame.url().includes('scene='))

function quantile(values, q) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
}

async function sweepDemo(page, box, ms, barPoint) {
  const until = performance.now() + ms
  let nextBarMove = 0
  for (let step = 0; performance.now() < until; step++) {
    if (barPoint && performance.now() >= nextBarMove) {
      await page.mouse.move(barPoint.x + (step % 2) * 3, barPoint.y)
      nextBarMove = performance.now() + 1000
    }
    const phase = (step % 120) / 120
    const x = box.x + box.width * (0.2 + 0.6 * phase)
    const y = box.y + box.height * (0.35 + 0.3 * Math.sin(phase * Math.PI * 2))
    await page.mouse.move(x, y)
    await sleep(SWEEP_STEP_MS)
  }
}

async function measureWindow({ page, frame, session, browserSession, box, barPoint }) {
  await frame.evaluate(() => window.__shell.startCadence())
  const before = { idle: await readAll(page), cpu: await processCpu(browserSession), main: await mainThread(session), presents: (await frame.evaluate(() => window.__shell.presents())).length, at: performance.now() }
  await sweepDemo(page, box, WINDOW_MS, barPoint)
  const after = { idle: await readAll(page), cpu: await processCpu(browserSession), main: await mainThread(session), presents: (await frame.evaluate(() => window.__shell.presents())).length, at: performance.now() }
  const intervals = await frame.evaluate(() => window.__shell.stopCadence())
  const seconds = (after.at - before.at) / 1000
  const perSecond = (value) => value / seconds
  const wordmarkRaf = (reading) => Object.entries(reading.rafSites).filter(([site]) => site.includes('wordmarkScene')).reduce((sum, [, count]) => sum + count, 0)
  return {
    missedPerSecond: perSecond(intervals.filter((interval) => interval > MISSED_FRAME_FACTOR * FRAME_MS).length),
    intervalP50Ms: quantile(intervals, 0.5),
    intervalP95Ms: quantile(intervals, 0.95),
    intervalMaxMs: intervals.length ? Math.max(...intervals) : null,
    presentsPerSecond: perSecond(after.presents - before.presents),
    wordmarkRafPerSecond: perSecond(wordmarkRaf(after.idle) - wordmarkRaf(before.idle)),
    mainTaskMsPerSecond: perSecond(after.main.task - before.main.task) * 1000,
    gpuProcessMsPerSecond: perSecond((after.cpu.GPU ?? 0) - (before.cpu.GPU ?? 0)) * 1000,
    rendererMsPerSecond: perSecond((after.cpu.renderer ?? 0) - (before.cpu.renderer ?? 0)) * 1000,
  }
}

const prefixed = (prefix, values) => Object.fromEntries(Object.entries(values).map(([key, value]) => [prefix + key[0].toUpperCase() + key.slice(1), value]))

async function loadOnce({ browser, browserSession, url, round, demo, variant }) {
  const context = await browser.createBrowserContext()
  const config = { round, demo, variant: variant.id }
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text().slice(0, 300)) })
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 })
    await page.evaluateOnNewDocument(pageInit, 'authored', false, true)
    await page.evaluateOnNewDocument(shellInit, variant.id)
    const session = await page.createCDPSession()
    await session.send('Performance.enable')
    const startMain = await mainThread(session)
    const startCpu = await processCpu(browserSession)
    await page.goto(url + '/?scene=' + demo, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    const navigationStart = await page.evaluate(() => performance.timeOrigin)
    await page.waitForSelector('html:not([data-opening])', { timeout: 30_000 })
    await sleep(Math.max(0, navigationStart + LOAD_MS - Date.now()))
    const loadMain = await mainThread(session)
    const loadCpu = await processCpu(browserSession)
    const frame = demoFrame(page)
    if (!frame) throw new Error('no demo frame on /?scene=' + demo)
    const marks = await page.evaluate(() => window.__shell.marks)
    const presents = await frame.evaluate(() => window.__shell.presents())
    const contexts = (await Promise.all(page.frames().map((each) => each.evaluate(() => window.__shell?.contexts() ?? []).catch(() => [])))).map((list, index) => list.map((entry) => ({ ...entry, document: page.frames()[index] === page.mainFrame() ? 'shell' : 'demo' }))).flat()
    const since = (at) => (at === null || at === undefined ? null : at - navigationStart)
    const load = {
      coverLiftMs: since(marks.coverLift),
      demoFirstFrameMs: since(presents[0]),
      wordmarkFirstFrameMs: since(marks.wordmarkReady),
      contexts: contexts.length,
      contextList: contexts.map(({ document, kind, at, connected }) => ({ document, kind, atMs: since(at), connected })),
      loadMainTaskMs: (loadMain.task - startMain.task) * 1000,
      loadGpuProcessMs: ((loadCpu.GPU ?? 0) - (startCpu.GPU ?? 0)) * 1000,
      loadRendererMs: ((loadCpu.renderer ?? 0) - (startCpu.renderer ?? 0)) * 1000,
    }
    const box = await page.$eval('.site-frame', (element) => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })
    const barPoint = await page.$eval('.site-bar-logo', (element) => { const r = element.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
    const bar = await measureWindow({ page, frame, session, browserSession, box, barPoint })
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await sleep(REST_MS)
    const rest = await measureWindow({ page, frame, session, browserSession, box, barPoint: null })
    return { ...config, ...load, ...prefixed('barDemo', { missedPerSecond: bar.missedPerSecond, intervalP50Ms: bar.intervalP50Ms, intervalP95Ms: bar.intervalP95Ms, intervalMaxMs: bar.intervalMaxMs, presentsPerSecond: bar.presentsPerSecond }), barWordmarkRafPerSecond: bar.wordmarkRafPerSecond, barMainTaskMsPerSecond: bar.mainTaskMsPerSecond, barGpuProcessMsPerSecond: bar.gpuProcessMsPerSecond, barRendererMsPerSecond: bar.rendererMsPerSecond, ...prefixed('demo', rest), errors }
  } catch (error) {
    const pages = await context.pages()
    const shown = pages.length ? await pages[0].evaluate(() => location.href + ' | ' + document.body.innerText.slice(0, 300)).catch(String) : 'no page'
    return { ...config, failed: String(error), shown }
  } finally {
    await context.close()
  }
}

function logRow(row) {
  if (row.failed) return console.log([row.round, row.demo, row.variant, 'FAILED', row.failed, row.shown].join('  '))
  const ms = (value) => (value === null ? '-' : value.toFixed(0))
  console.log([
    row.round, row.demo, row.variant,
    'cover ' + ms(row.coverLiftMs), 'demo 1st ' + ms(row.demoFirstFrameMs), 'wordmark 1st ' + ms(row.wordmarkFirstFrameMs), 'contexts ' + row.contextList.map(({ document, kind }) => document + ':' + kind).join(','),
    'load main ' + ms(row.loadMainTaskMs) + ' gpu-proc ' + ms(row.loadGpuProcessMs),
    '| bar: wordmark ' + row.barWordmarkRafPerSecond.toFixed(0) + ' raf/s, missed ' + row.barDemoMissedPerSecond.toFixed(1) + '/s, p95 ' + (row.barDemoIntervalP95Ms?.toFixed(1) ?? '-') + ' ms, presents ' + row.barDemoPresentsPerSecond.toFixed(0) + '/s, main ' + row.barMainTaskMsPerSecond.toFixed(0) + ', gpu-proc ' + row.barGpuProcessMsPerSecond.toFixed(0),
    '| demo: wordmark ' + row.demoWordmarkRafPerSecond.toFixed(0) + ' raf/s, missed ' + row.demoMissedPerSecond.toFixed(1) + '/s, p95 ' + (row.demoIntervalP95Ms?.toFixed(1) ?? '-') + ' ms, presents ' + row.demoPresentsPerSecond.toFixed(0) + '/s, main ' + row.demoMainTaskMsPerSecond.toFixed(0) + ', gpu-proc ' + row.demoGpuProcessMsPerSecond.toFixed(0),
    row.errors.length ? 'errors=' + row.errors.length : '',
  ].join('  '))
}

export async function shellMode() {
  const served = process.env.SERVE === 'build' ? 'build' : 'dev'
  const { server, url } = served === 'build' ? await startBuiltServer() : await startServer(labRoot)
  const browser = await launch()
  const browserSession = await browser.target().createCDPSession()
  const rows = []
  try {
    for (let round = 0; round < ROUNDS; round++) {
      for (const demo of DEMOS) {
        const shift = round % VARIANTS.length
        for (const variant of [...VARIANTS.slice(shift), ...VARIANTS.slice(0, shift)]) {
          const row = await loadOnce({ browser, browserSession, url, round, demo, variant })
          rows.push(row)
          logRow(row)
        }
      }
    }
    const differences = pairedDifferences(rows, { baseline: 'static', metrics: METRICS, group: 'demo' })
    for (const { demo, variant, metric, n, mean, low, high } of differences) {
      console.log([demo, variant + ' − static', metric, mean.toFixed(2), '[' + low.toFixed(2) + ', ' + high.toFixed(2) + ']', 'n=' + n].join('  '))
    }
    return { chrome: await browser.version(), headless: HEADLESS, served, transformed, rows, differences }
  } finally {
    await browser.close()
    await server.close()
  }
}
