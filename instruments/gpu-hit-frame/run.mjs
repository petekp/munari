// gpu-hit-frame probe — whether a /gpu click hits the mesh of a frame that is
// not on screen yet.
//
// The law under test: the pointer gate (gpuPointerGate.ts) raycasts the CPU
// mesh that the latest onFrame deformed, while a canvas may keep up to two
// submitted frames unfinished on the GPU (decisions.md #116). During motion a
// press can then land on geometry one or two frames ahead of the pixels.
//
// Measured 2026-12-12 on m2 (Apple M2, Metal, headless Chrome, DPR 2, one
// frame each 15.6 ms), 120 presses per CPU throttle rate: the raycast hit the
// latest lens's row in 479 of 480 presses and releases, so it does use the
// mesh of the latest onFrame. The page never had two frames drawn and not
// seen finished at a press; it had one in 38 of 120 pointerdowns at 1x. With
// the lens moving 1 px or more in the latest frame, the pointerdown's raycast
// row differed from the newest GPU-finished frame's row in 2 of 63 presses at
// 1x and 3 of 59 at 4x, from the row one frame behind the latest in 9 of 63
// and 12 of 59, and from the row two behind in 11 of 63 and 26 of 59. Against
// the first two references each difference was one row. The rows differ
// because onFrame moves the mesh before its frame reaches the screen; a
// second frame in flight (#116) was never seen at a press.
//
// Method: gpu-studio's fisheye tab, its lens pinned with setFisheyeFocus and
// sent between rows 4 and 23 each trial, pressed and released with a real
// mouse at a random point while the focus spring moves. A wrapper on
// GPUQueue.prototype.submit tags each submission with the frame it belongs to
// and the lens that frame drew, and marks the frame finished when
// onSubmittedWorkDone resolves. At the trusted pointerdown and pointerup,
// before the gate's own listeners, the page records the render count, the
// newest GPU-finished frame, the frames between them, and the row under the
// pointer for the latest, finished and two earlier lenses. The relayed event's
// target names the row the raycast hit; the relayed click names the row the
// press activated.
//
// No reference here is exactly what is on screen. The page learns a frame
// finished only when onSubmittedWorkDone resolves on the main thread, which
// can be later than the GPU finished it, and the compositor shows a frame some
// time after that. So the probe compares the raycast row with three frames:
// the newest the page has seen finish, and the frames one and two behind the
// latest draw. Headless Chrome has no display, and its frames run on its own
// begin-frame clock, not a panel's refresh.
//
// Ownership: this file drives and records. gpu-studio's handle owns the lens
// state and the row a lens draws at a client y (fisheyeRowAt). The gate's
// hit testing is gpuPointerGate.ts; this probe reads it and changes nothing.
//
// Run: npm run probe:gpu-hit-frame. TRIALS (default 100) per CPU throttle
// rate; THROTTLES (default "1,4"); HIT_FRAME_OUT writes every trial as JSON,
// and HIT_FRAME_IN prints the summary of such a file without a browser.

import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createServer } from 'vite'
import { openGatePage } from '../gpuGatePage.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { waitForStudio, waitForStudioIdle } from '../gpu-runtime/helpers.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const TRIALS = Number(process.env.TRIALS ?? 100)
const THROTTLES = (process.env.THROTTLES ?? '1,4').split(',').map(Number)
// The trials alternate the lens between these rows: 19 rows, 418 px of focus
// travel, so the spring passes most rows of the panel at speed.
const LENS_ROWS = [23, 4]
// The spring's travel between the two rows lasts about this many frames.
const MOTION_FRAMES = 30
// Fewer moving presses than this cannot bound a rate usefully.
const MIN_MOVING = 50
// Below this share, the row the page computes for the latest lens is not the
// row the raycast hit, so the inverse map, not the gate, would be measured.
const MIN_APPARATUS_AGREEMENT = 0.95

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const between = (lo, hi) => lo + Math.random() * (hi - lo)

/** Wilson score interval, 95 %, for k of n. */
function wilson(k, n) {
  if (n === 0) return [0, 1]
  const z = 1.96
  const p = k / n
  const centre = (p + (z * z) / (2 * n)) / (1 + (z * z) / n)
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n)
  return [Math.max(0, centre - half), Math.min(1, centre + half)]
}

const share = (k, n) => {
  const [lo, hi] = wilson(k, n)
  return `${k}/${n} (${((100 * k) / Math.max(1, n)).toFixed(1)} %, 95 % interval ${(100 * lo).toFixed(1)} to ${(100 * hi).toFixed(1)} %)`
}

// Runs in the page. Installed once the canvas is idle, so no submission is
// outstanding when the wrapper starts counting.
function installRecorder() {
  const studio = window.__gpuStudio
  if (!studio) throw new Error('gpu-hit-frame: window.__gpuStudio is missing')
  const frames = new Map()
  const lastSubmitOf = new Map()
  let finishedFrame = studio.stats().renderCount
  let seq = 0
  const submit = GPUQueue.prototype.submit
  GPUQueue.prototype.submit = function (buffers) {
    const result = submit.call(this, buffers)
    const mine = ++seq
    const before = studio.stats().renderCount
    const tag = { frame: null }
    // A frame's submissions run before its render count rises in the same
    // task; one made outside a frame leaves the count where it was. The lens
    // is read once the task ends, because a texture's mipmap submission runs
    // before the Surface's onFrame moves the lens.
    queueMicrotask(() => {
      const after = studio.stats().renderCount
      if (after <= before) return
      tag.frame = after
      lastSubmitOf.set(after, mine)
      frames.set(after, { lens: studio.fisheyeState(), drawnAt: performance.now(), finishedAt: null })
      frames.delete(after - 16)
      lastSubmitOf.delete(after - 16)
    })
    this.onSubmittedWorkDone().then(() => {
      if (tag.frame === null || lastSubmitOf.get(tag.frame) !== mine) return
      const frame = frames.get(tag.frame)
      if (frame) frame.finishedAt = performance.now()
      finishedFrame = Math.max(finishedFrame, tag.frame)
    })
    return result
  }

  const rowOf = (target) => {
    const row = target instanceof Element ? target.closest('[data-testid^="fisheye-row-"]') : null
    return row ? Number(row.dataset.testid.slice('fisheye-row-'.length)) : null
  }
  const lensOf = (frame) => {
    const lens = frames.get(frame)?.lens
    return lens ? { focusDomY: lens.focusDomY, amp: lens.amp } : null
  }
  const rowUnder = (y, lens) => (lens ? studio.fisheyeRowAt(y, lens) : undefined)
  let trial = { down: null, up: null, click: null }
  let pending = null
  const snapshot = (e) => {
    const stats = studio.stats()
    const latest = stats.renderCount
    const latestLens = studio.fisheyeState()
    const finishedLens = lensOf(finishedFrame)
    const t = performance.now()
    return {
      t,
      // Filled in when the page sees the latest frame finish, after the press.
      latestFrame: frames.get(latest) ?? null,
      sinceLatestDrawMs: frames.has(latest) ? t - frames.get(latest).drawnAt : null,
      drawIntervalMs: frames.has(latest) && frames.has(latest - 1) ? frames.get(latest).drawnAt - frames.get(latest - 1).drawnAt : null,
      x: e.clientX,
      y: e.clientY,
      renderCount: latest,
      finishedFrame,
      unfinished: latest - finishedFrame,
      framePending: stats.framePending,
      workClaims: stats.workClaims,
      latestLens,
      finishedLens,
      latestFrameLens: lensOf(latest),
      behind1Lens: lensOf(latest - 1),
      rowLatest: rowUnder(e.clientY, latestLens),
      rowFinished: rowUnder(e.clientY, finishedLens),
      rowBehind1: rowUnder(e.clientY, lensOf(latest - 1)),
      rowBehind2: rowUnder(e.clientY, lensOf(latest - 2)),
      nativeRow: rowOf(e.target),
      relayed: false,
      raycastRow: null,
    }
  }
  const onPointer = (kind) => (e) => {
    if (e.isTrusted) {
      trial[kind] = snapshot(e)
      pending = kind
    } else if (pending === kind && trial[kind]) {
      trial[kind].relayed = true
      trial[kind].raycastRow = rowOf(e.target)
      pending = null
    }
  }
  window.addEventListener('pointerdown', onPointer('down'), true)
  window.addEventListener('pointerup', onPointer('up'), true)
  window.addEventListener('click', (e) => {
    if (!e.isTrusted || rowOf(e.target) !== null) trial.click = { row: rowOf(e.target), relayed: !e.isTrusted }
  }, true)
  window.__hitFrame = {
    take() {
      const done = trial
      for (const kind of ['down', 'up']) {
        const event = done[kind]
        if (!event) continue
        const frame = event.latestFrame
        event.latestFinishedAfterMs = frame && frame.finishedAt !== null ? frame.finishedAt - event.t : null
        delete event.latestFrame
      }
      trial = { down: null, up: null, click: null }
      pending = null
      return done
    },
  }
}

async function adapterInfo(page) {
  return page.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter()
    const info = adapter?.info
    return info ? `${info.vendor} ${info.architecture} ${info.description}`.trim() : 'no adapter'
  })
}

async function runCondition(browser, baseUrl, throttle) {
  const { page, errors } = await openGatePage(browser, `${baseUrl}/?scene=gpu-studio&bare=1&tab=fisheye`, {
    width: 1200,
    height: 900,
    deviceScaleFactor: 2,
  })
  try {
    await page.waitForFunction(() => Boolean(window.__gpuStudio), { timeout: 10_000 })
    await waitForStudio(page, 'Fisheye in the scene', () => window.__gpuStudio?.presentation() === 'scene')
    await waitForStudio(page, 'Flat fisheye lens at rest', () => window.__gpuStudio?.fisheyeState()?.resting === true)
    await waitForStudioIdle(page)
    const adapter = await adapterInfo(page)
    // The lens is flat here, so these points are the rows' unwarped places.
    const flat = await page.evaluate(() => ({
      x: window.__gpuStudio.fisheyePoint(12, 'row').x,
      top: window.__gpuStudio.fisheyePoint(1, 'row').y,
      bottom: window.__gpuStudio.fisheyePoint(26, 'row').y,
    }))
    await page.evaluate(installRecorder)
    const cdp = await page.createCDPSession()
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle })

    const rest = (row) =>
      waitForStudio(page, `Fisheye lens at rest on row ${row}`, (target) => {
        const lens = window.__gpuStudio?.fisheyeState()
        return lens?.resting === true && lens.focusRow === target
      }, { args: [row] })
    await page.evaluate((row) => window.__gpuStudio.setFisheyeFocus(row), LENS_ROWS[1])
    await rest(LENS_ROWS[1])

    const trials = []
    for (let i = 0; i < TRIALS; i++) {
      const row = LENS_ROWS[i % 2]
      // The press waits a random count of frames into the spring's travel,
      // so each throttle rate presses at the same points of the motion.
      const frames = Math.ceil(between(0, MOTION_FRAMES))
      await page.evaluate((r) => window.__gpuStudio.setFisheyeFocus(r), row)
      const start = await page.evaluate(() => window.__gpuStudio.stats().renderCount)
      await page.waitForFunction((n) => window.__gpuStudio.stats().renderCount >= n, { polling: 'raf' }, start + frames)
      await page.mouse.move(flat.x, between(flat.top, flat.bottom))
      // A move is dispatched with the frame; a random wait after it spreads
      // the press across the frame interval.
      await sleep(between(0, 34))
      await page.mouse.down()
      await sleep(between(30, 90))
      await page.mouse.up()
      await rest(row)
      await sleep(50)
      const record = await page.evaluate(() => window.__hitFrame.take())
      trials.push({ throttle, lensRow: row, ...record })
    }
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await page.evaluate(() => window.__gpuStudio.setFisheyeFocus(null))
    return { throttle, adapter, trials, errors: [...errors] }
  } finally {
    await page.close()
  }
}

// The frames a display might be showing at a press, newest first: the newest
// the page has seen finish on the GPU, and the frames one and two behind the
// latest draw.
const REFERENCES = [
  ['newest GPU-finished frame', 'rowFinished'],
  ['frame one behind the latest', 'rowBehind1'],
  ['frame two behind the latest', 'rowBehind2'],
]

// Moving: the latest frame drew the lens somewhere the frame before it did not.
const moved = (e) =>
  Boolean(e?.latestFrameLens && e.behind1Lens) &&
  (e.latestFrameLens.focusDomY !== e.behind1Lens.focusDomY || e.latestFrameLens.amp !== e.behind1Lens.amp)

// A lens step under this moves no row boundary far enough to matter, and
// most of the spring's frames are its slow tail; the rates are printed for
// both sets.
const FAST_STEP_PX = 1
const lensStep = (e) => Math.abs(e.latestFrameLens.focusDomY - e.behind1Lens.focusDomY)

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0
}

function summarize({ throttle, adapter, trials, errors }) {
  const lines = [`CPU throttle ${throttle}x, adapter ${adapter}: ${trials.length} presses`]
  const problems = []
  for (const kind of ['down', 'up']) {
    const movingEvents = trials.map((t) => t[kind]).filter(moved)
    const events = movingEvents.filter((e) => e.relayed)
    const native = events.filter((e) => e.nativeRow !== null).length
    const agree = events.filter((e) => e.raycastRow === e.rowLatest).length
    const tagged = events.filter((e) => e.latestFrameLens?.focusDomY === e.latestLens?.focusDomY).length
    const ahead = new Map()
    for (const e of events) ahead.set(e.unfinished, (ahead.get(e.unfinished) ?? 0) + 1)
    const aheadText = [...ahead].sort((a, b) => a[0] - b[0]).map(([k, n]) => `${k}: ${n}`).join(', ')
    const gap = events.map((e) => Math.abs(e.latestLens.focusDomY - (e.finishedLens?.focusDomY ?? e.latestLens.focusDomY)))
    lines.push(`  pointer${kind} with the lens moving: ${events.length} relayed${movingEvents.length > events.length ? `, ${movingEvents.length - events.length} not relayed` : ''}${native ? `, ${native} by the native route` : ''}`)
    lines.push(`    frames drawn and not seen GPU-finished (frames: presses): ${aheadText}; median ${median(events.map((e) => e.unfinished))}`)
    const since = events.map((e) => e.sinceLatestDrawMs).filter((v) => v !== null)
    const after = events.map((e) => e.latestFinishedAfterMs).filter((v) => v !== null)
    const interval = events.map((e) => e.drawIntervalMs).filter((v) => v !== null)
    lines.push(`    ms from the latest draw to the press: median ${median(since).toFixed(1)}, max ${Math.max(0, ...since).toFixed(1)}; frame interval median ${median(interval).toFixed(1)}`)
    lines.push(`    ms from the press until the page saw the latest frame finish: median ${median(after).toFixed(1)}, range ${Math.min(...after).toFixed(1)} to ${Math.max(...after).toFixed(1)}`)
    lines.push(`    lens focus moved ${median(gap).toFixed(1)} px median, ${Math.max(0, ...gap).toFixed(1)} px max, from the newest GPU-finished frame to the latest`)
    lines.push(`    raycast row = the latest lens's row (apparatus): ${agree}/${events.length}`)
    for (const [label, key] of REFERENCES) {
      const judged = events.filter((e) => e[key] !== undefined)
      const raycastOff = judged.filter((e) => e.raycastRow !== e[key])
      const lensOff = judged.filter((e) => e.rowLatest !== e[key]).length
      const fast = judged.filter((e) => lensStep(e) >= FAST_STEP_PX)
      const fastOff = raycastOff.filter((e) => lensStep(e) >= FAST_STEP_PX).length
      lines.push(`    raycast row differs from the ${label}'s row: ${share(raycastOff.length, judged.length)}; latest lens's row differs: ${lensOff}`)
      lines.push(`      with the lens moving ${FAST_STEP_PX} px or more in the latest frame: ${share(fastOff, fast.length)}`)
    }
    if (kind === 'down' && events.length < MIN_MOVING) problems.push(`only ${events.length} relayed presses during motion at ${throttle}x, fewer than ${MIN_MOVING}`)
    if (events.length && agree / events.length < MIN_APPARATUS_AGREEMENT) {
      problems.push(`pointer${kind} at ${throttle}x: the raycast row matched the latest lens's row in only ${agree}/${events.length} presses`)
    }
    if (tagged !== events.length) {
      problems.push(`pointer${kind} at ${throttle}x: ${events.length - tagged} presses found the latest frame tagged with another lens`)
    }
  }
  // A relayed click goes to the nearest element holding both the press and
  // the release targets, so a release on another row activates no row.
  const presses = trials.filter((t) => moved(t.down) && t.down.relayed)
  const activated = presses.filter((t) => t.click?.row !== undefined && t.click.row !== null)
  lines.push(`  clicks of presses moving at pointerdown: ${activated.length}/${presses.length} activated a row, ${presses.length - activated.length} activated none`)
  for (const [label, key] of REFERENCES) {
    const judged = activated.filter((t) => t.down[key] !== undefined)
    const wrong = judged.filter((t) => t.click.row !== t.down[key])
    const fast = judged.filter((t) => lensStep(t.down) >= FAST_STEP_PX)
    const fastWrong = wrong.filter((t) => lensStep(t.down) >= FAST_STEP_PX).length
    lines.push(`    activated a row other than the ${label}'s row at pointerdown: ${share(wrong.length, judged.length)}`)
    lines.push(`      with the lens moving ${FAST_STEP_PX} px or more in the latest frame: ${share(fastWrong, fast.length)}`)
  }
  if (errors.length) problems.push(...errors.map((e) => `page error at ${throttle}x: ${e}`))
  return { lines, problems }
}

async function measure() {
  const chromePath = findChrome()
  if (!chromePath) throw new Error('gpu-hit-frame: Chrome executable is required (set CHROME_PATH)')
  let browser
  let server
  try {
    browser = await launchChrome({
      executablePath: chromePath,
      headless: true,
      args: [
        ...WEBGPU_CHROME_ARGS,
        '--enable-features=CanvasDrawElement',
        '--ignore-gpu-blocklist',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
      ],
    })
    server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
    await server.listen()
    const port = server.config.server.port ?? server.httpServer.address().port
    const runs = []
    for (const throttle of THROTTLES) runs.push(await runCondition(browser, `http://localhost:${port}`, throttle))
    if (process.env.HIT_FRAME_OUT) writeFileSync(process.env.HIT_FRAME_OUT, JSON.stringify(runs, null, 1))
    return runs
  } finally {
    await browser?.close()
    await server?.close()
  }
}

const runs = process.env.HIT_FRAME_IN ? JSON.parse(readFileSync(process.env.HIT_FRAME_IN, 'utf8')) : await measure()
const problems = []
for (const run of runs) {
  const summary = summarize(run)
  console.log(summary.lines.join('\n'))
  problems.push(...summary.problems)
}
if (problems.length) {
  console.error('\ngpu-hit-frame: the measurement is not valid:')
  for (const p of problems) console.error(`  ${p}`)
  process.exitCode = 1
}
