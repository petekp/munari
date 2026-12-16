// flight-airborne-cost — what a Flight frame costs the page's main thread
// with one card in the air and with four.
//
// Each Flight card flies on its own, so a frame steps and draws every
// airborne card. This probe crumples one card, or four at once, from a fresh
// page. It times the frames on which exactly that many cards are in the air,
// the scene presents every one of them (each card's page slot is hidden),
// and the renderer took a canvas texture. A frame's cost is the time spent in
// animation frame callbacks, where the flights step and the renderer encodes
// its draw. Separately, the crumple's whole main-thread time, from Chrome's
// TaskDuration metric, is divided by every frame rendered from the press
// until the board drops the cards. That figure adds React renders, style and
// layout, and covers the lift and the last cards' exit as well as the frames
// with every card in the air.
//
// The unit is a trial: one page load and one crumple. Trials run in pairs,
// one card and four, in ABBA order, after one unreported pair that compiles
// the shaders and warms Vite's transforms, which later pages share. The
// estimate for each count is the mean of the trial means with its 95%
// t-interval, and the cost of the three added cards is the mean of the
// within-pair differences with its paired 95% t-interval.
//
// Each trial also reports its longest frame's callback time, so one slow
// frame is not averaged away; that estimate and its paired difference are
// built the same way. On the M2 (2026-12-15) the longest frame was always the
// first with every card drawn: about 4.3 ms for one card, 10.6 to 14.5 ms for
// four lifted in the same frame, then about 1 ms a frame.
//
// Not measured: GPU execution time and CPU time in the GPU process or the
// compositor; when a frame reaches the display, since headless Chrome has no
// display to pace it; pointer-driven flights, which add hit tests, relayed
// events and texture refreshes; and the first frame of a lift on its own,
// which the whole-crumple figure folds in. Limits, with the way each moves
// the result: the page runs on Vite's dev server with React's development
// build, which overstates main-thread time against a production build; all
// trials share one browser launch on one machine, so the intervals leave out
// variation between launches and machines and understate the spread; the
// device scale of 2 is emulated through setViewport rather than set at
// launch, and the cards and slots are one fixed set, which move the result
// in no known direction. Both figures include the probe's
// own wrappers and any other page work in those frames. Without cross-origin
// isolation Chrome coarsens performance.now to 100 µs, so single frames read
// in 100 µs steps and only means carry information. The interval p95 and
// the count of gaps over 50 ms, three missed vsyncs at 60 Hz, come from
// consecutive animation frames that both qualify.
//
// Environment: AIRBORNE_TRIALS=<integer ≥ 2 per count, default 6>, CHROME_PATH.
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { flightReady, waitForFlightBoardAtRest } from '../flightBoard.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const labRoot = path.resolve(here, '..', '..', 'apps', 'lab')
const TRIALS = Number(process.env.AIRBORNE_TRIALS ?? 6)
assert.ok(Number.isInteger(TRIALS) && TRIALS >= 2, `AIRBORNE_TRIALS must be an integer of at least 2, got ${process.env.AIRBORNE_TRIALS}`)
const CARDS = { 1: ['c1'], 4: ['c1', 'c2', 'c5', 'c6'] }
// Fewer frames than this with every card in the air means the crumples did
// not overlap, so the trial measured something else.
const MIN_FRAMES = 20
const LONG_GAP_MS = 50
// Two-sided 95% Student t quantiles for 1 to 30 degrees of freedom; above 30
// the Cornish-Fisher expansion around the normal quantile is within 0.001.
const T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
  2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042]
function t95(df) {
  if (df <= T95.length) return T95[df - 1]
  const z = 1.959964
  return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df ** 2)
}

function interval(values) {
  const n = values.length
  const mean = values.reduce((sum, v) => sum + v, 0) / n
  const sd = Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (n - 1))
  const half = t95(n - 1) * sd / Math.sqrt(n)
  return { mean, low: mean - half, high: mean + half }
}

const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.round(q * (sorted.length - 1)))]
}

function observeFrames() {
  const S = { on: false, frames: [], lastT: null }
  window.__airborneCost = S
  const raf = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (callback) => raf((t) => {
    if (S.on && S.lastT !== t) {
      S.lastT = t
      S.frames.push({ t, at: S.frames.length, ms: 0, rendered: 0, airborne: 0, scene: 0 })
    }
    const start = performance.now()
    try {
      callback(t)
    } finally {
      const frame = S.on ? S.frames.at(-1) : undefined
      if (frame) {
        frame.ms += performance.now() - start
        // Counted after the callback's time is taken: reading computed style
        // first would flush style the frame's own rect reads would pay.
        frame.airborne = window.__flight?.flights.size ?? 0
        frame.scene = [...document.querySelectorAll('.l14-slot [data-gpu-page-slot]')].filter((slot) => getComputedStyle(slot).visibility === 'hidden').length
      }
    }
  })
  const take = GPUCanvasContext.prototype.getCurrentTexture
  GPUCanvasContext.prototype.getCurrentTexture = function (...args) {
    if (S.on && S.frames.length) S.frames[S.frames.length - 1].rendered++
    return take.apply(this, args)
  }
}

const chrome = findChrome()
assert.ok(chrome, 'Set CHROME_PATH to an installed Chrome executable')
const server = await createServer({ root: labRoot, server: { host: '127.0.0.1', port: 0 }, logLevel: 'warn' })
await server.listen()
const base = `http://127.0.0.1:${server.httpServer.address().port}`
const browser = await launchChrome({
  executablePath: chrome,
  headless: true,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
})

async function trial(count) {
  const page = await browser.newPage()
  try {
    await page.setViewport({ width: 1200, height: 820, deviceScaleFactor: 2 })
    await page.evaluateOnNewDocument(observeFrames)
    const cdp = await page.createCDPSession()
    await cdp.send('Performance.enable')
    await page.goto(`${base}/?scene=flight&bare`, { waitUntil: 'load' })
    await page.waitForFunction(flightReady, { timeout: 30_000 })
    await waitForFlightBoardAtRest(page)
    const taskSeconds = async () => (await cdp.send('Performance.getMetrics')).metrics.find((metric) => metric.name === 'TaskDuration').value
    const before = await taskSeconds()
    // Enter on a focused ✕ is a trusted click with no press count, the
    // keyboard delete; a script's click() is untrusted and the ✕ ignores it.
    await page.evaluate(() => { window.__airborneCost.on = true })
    for (const id of CARDS[count]) {
      await page.focus(`.l14-card[data-card="${id}"] .l14-del`)
      await page.keyboard.press('Enter')
    }
    // Polled on a timer: polling on animation frames would add its own
    // callback to every frame measured.
    await page.waitForFunction((n) => document.querySelectorAll('.l14-slot').length === 8 - n && !window.__flight, { timeout: 15_000, polling: 50 }, count)
    const after = await taskSeconds()
    const frames = await page.evaluate(() => {
      window.__airborneCost.on = false
      return window.__airborneCost.frames
    })
    const rendered = frames.filter((frame) => frame.rendered > 0)
    const full = rendered.filter((frame) => frame.airborne === count && frame.scene === count)
    const intervals = full.slice(1).filter((frame, i) => frame.at === full[i].at + 1).map((frame) => frame.t - frames[frame.at - 1].t)
    return {
      count,
      frames: full.length,
      callbackMs: full.reduce((sum, frame) => sum + frame.ms, 0) / Math.max(1, full.length),
      maxCallbackMs: Math.max(0, ...full.map((frame) => frame.ms)),
      maxCallbackFrame: full.reduce((at, frame, i) => (frame.ms > full[at].ms ? i : at), 0),
      firstCallbacksMs: full.slice(0, 4).map((frame) => Number(frame.ms.toFixed(1))),
      taskMsPerFrame: ((after - before) * 1000) / Math.max(1, rendered.length),
      intervalP95: intervals.length ? quantile(intervals, 0.95) : null,
      longGaps: intervals.filter((ms) => ms > LONG_GAP_MS).length,
    }
  } finally {
    await page.close()
  }
}

const results = { 1: [], 4: [] }
try {
  await trial(1)
  await trial(4)
  for (let i = 0; i < TRIALS; i++) {
    for (const count of i % 2 === 0 ? [1, 4] : [4, 1]) {
      const result = await trial(count)
      console.log(JSON.stringify(result))
      assert.ok(result.frames >= MIN_FRAMES, `${count} card(s): ${result.frames} frames presented every card in the air, under ${MIN_FRAMES}, so the trial measured nothing`)
      results[count].push(result)
    }
  }
} finally {
  await browser.close()
  await server.close()
}

for (const count of [1, 4]) {
  const callback = interval(results[count].map((result) => result.callbackMs))
  const longest = interval(results[count].map((result) => result.maxCallbackMs))
  const task = interval(results[count].map((result) => result.taskMsPerFrame))
  const p95 = results[count].map((result) => result.intervalP95).filter((ms) => ms !== null)
  const longGaps = results[count].reduce((sum, result) => sum + result.longGaps, 0)
  console.log(`${count} card(s) in the air, ${results[count].length} trials: ` +
    `frame callbacks ${callback.mean.toFixed(2)} ms per frame (95% ${callback.low.toFixed(2)} to ${callback.high.toFixed(2)}), ` +
    `longest frame's callbacks ${longest.mean.toFixed(2)} ms (95% ${longest.low.toFixed(2)} to ${longest.high.toFixed(2)}), ` +
    `main thread ${task.mean.toFixed(2)} ms per rendered frame over the whole crumple (95% ${task.low.toFixed(2)} to ${task.high.toFixed(2)}), ` +
    `frame interval p95 ${p95.length ? Math.max(...p95).toFixed(1) : 'n/a'} ms in the worst trial, ${longGaps} gaps over ${LONG_GAP_MS} ms`)
}
const added = (key) => interval(results[4].map((result, i) => result[key] - results[1][i][key]))
const callbackAdded = added('callbackMs')
const taskAdded = added('taskMsPerFrame')
const longestAdded = added('maxCallbackMs')
console.log(`three more cards in the air, ${TRIALS} pairs: ` +
  `frame callbacks +${callbackAdded.mean.toFixed(2)} ms per frame (95% ${callbackAdded.low.toFixed(2)} to ${callbackAdded.high.toFixed(2)}), ` +
  `longest frame's callbacks +${longestAdded.mean.toFixed(2)} ms (95% ${longestAdded.low.toFixed(2)} to ${longestAdded.high.toFixed(2)}), ` +
  `main thread +${taskAdded.mean.toFixed(2)} ms per rendered frame (95% ${taskAdded.low.toFixed(2)} to ${taskAdded.high.toFixed(2)})`)
