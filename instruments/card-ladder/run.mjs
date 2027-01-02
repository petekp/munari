// Card-ladder probe — measures how /gpu Surface scaling behaves across
// 1, 8, 24, and 64 identical rounded cards in active, scroll, and hover modes.
//
// Builds the fixture once with Vite, serves it with `preview` (no file
// watching), and runs interleaved rounds across COUNTS. Each case opens a fresh
// browser page, installs `passTimer.mjs`, counts `GPUQueue.prototype.submit`
// and `Document.prototype.elementsFromPoint`, and records CDP main-thread
// metrics (`TaskDuration`, `ScriptDuration`, `LayoutCount`,
// `RecalcStyleCount`). Manual probe: not wired into CI.
//
// Limits: synthetic identical cards with plain text and one button (no video,
// finishes, shadows, or backdrop blur); one machine and Chrome build; `passMs`
// adds the active-interval union of each frame's render passes in `BigInt`
// nanoseconds (`instruments/passTimer.mjs`), leaving out idle gaps between
// passes, uploads, copies, CPU work, presentation, and overlap across adjacent
// frames; `scroll` uses default 320 px overscan so cards outside the viewport
// window leave the draw list; `active` and `hover` set `overscan={-1}` so all
// N cards stay live.
//
// Usage:
//   ROUNDS=3 COUNTS=1,8,24,64 CARD_LADDER_OUT=/tmp/card-ladder.json node instruments/card-ladder/run.mjs
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build, preview } from 'vite'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { installPassTimer } from '../passTimer.mjs'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'

const here = import.meta.dirname
const counts = (process.env.COUNTS ?? '1,8,24,64')
  .split(',')
  .map((value) => Number(value.trim()))
  .filter((value) => Number.isInteger(value) && value > 0)
const rounds = Number(process.env.ROUNDS ?? '3')
const modes = (process.env.MODES ?? 'active,scroll,hover')
  .split(',')
  .map((value) => value.trim())
  .filter((value) => value === 'active' || value === 'scroll' || value === 'hover')
const outFile = path.resolve(process.env.CARD_LADDER_OUT ?? path.join(tmpdir(), 'munari-card-ladder', 'card-ladder.json'))
const siteDir = path.join(path.dirname(outFile), 'site')

assert.ok(counts.length > 0, 'COUNTS must list at least one positive integer')
assert.ok(Number.isInteger(rounds) && rounds > 0, 'ROUNDS must be a positive integer')
assert.ok(modes.length > 0, 'MODES must include active, scroll, or hover')

const VIEWPORT = { width: 1280, height: 820, deviceScaleFactor: 2 }
const ACTIVE_FRAMES = 60
const SCROLL_STEPS = 48
const HOVER_MOVES = 60

function installCounters() {
  const counters = { submits: 0, elemsFromPoint: 0 }
  window.__cardLadderCounters = counters
  const origSubmit = GPUQueue.prototype.submit
  GPUQueue.prototype.submit = function (...args) {
    counters.submits++
    return origSubmit.apply(this, args)
  }
  const origElems = Document.prototype.elementsFromPoint
  Document.prototype.elementsFromPoint = function (...args) {
    counters.elemsFromPoint++
    return origElems.apply(this, args)
  }
}

function metricMap(result) {
  const map = new Map()
  for (const item of result.metrics) map.set(item.name, item.value)
  return map
}

function diffMetric(after, before, name) {
  return (after.get(name) ?? 0) - (before.get(name) ?? 0)
}

function median(values) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return {
    median: median(values),
    min: sorted[0] ?? 0,
    max: sorted[sorted.length - 1] ?? 0,
  }
}

async function waitFrames(page, n) {
  await page.evaluate(
    (frames) =>
      new Promise((resolve) => {
        let left = frames
        const step = () => {
          left--
          if (left <= 0) resolve()
          else requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
    n,
  )
}

async function pauseAndDrain(page) {
  await page.evaluate(() => {
    window.passTimer.paused = true
  })
  await page.waitForFunction(() => window.passTimer.pending === 0, { timeout: 15_000 })
}

async function snapshot(page, cdp) {
  const [timer, counters, perf] = await Promise.all([
    page.evaluate(() => ({
      frames: window.passTimer.frames,
      passMs: window.passTimer.passMs,
      passes: window.passTimer.passes,
      untimed: window.passTimer.untimed,
      timed: window.passTimer.timed,
    })),
    page.evaluate(() => ({
      submits: window.__cardLadderCounters.submits,
      elemsFromPoint: window.__cardLadderCounters.elemsFromPoint,
    })),
    cdp.send('Performance.getMetrics'),
  ])
  return { timer, counters, perf: metricMap(perf) }
}

function deltaOf(before, after, wallMs) {
  return {
    wallMs,
    frames: after.timer.frames - before.timer.frames,
    passMs: after.timer.passMs - before.timer.passMs,
    passes: after.timer.passes - before.timer.passes,
    untimed: after.timer.untimed - before.timer.untimed,
    timed: after.timer.timed,
    submits: after.counters.submits - before.counters.submits,
    elemsFromPoint: after.counters.elemsFromPoint - before.counters.elemsFromPoint,
    taskMs: diffMetric(after.perf, before.perf, 'TaskDuration') * 1000,
    scriptMs: diffMetric(after.perf, before.perf, 'ScriptDuration') * 1000,
    layoutCount: diffMetric(after.perf, before.perf, 'LayoutCount'),
    recalcCount: diffMetric(after.perf, before.perf, 'RecalcStyleCount'),
  }
}

async function measureCase(browser, baseUrl, round, count, mode) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`HTTP ${response.status()} ${response.url()}`)
  })
  const cdp = await page.createCDPSession()
  try {
    await cdp.send('Performance.enable')
    await page.setViewport(VIEWPORT)
    await page.evaluateOnNewDocument(installPassTimer)
    await page.evaluateOnNewDocument(installCounters)
    await page.goto(`${baseUrl}/?count=${count}&mode=${mode}`, { waitUntil: 'load' })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForFunction(() => window.__cardLadder?.ready === true, { timeout: 20_000 })
    const inViewCount = await page.evaluate(() =>
      [...document.querySelectorAll('.cl-slot')].filter((el) => {
        const r = el.getBoundingClientRect()
        return r.bottom > 0 && r.top < window.innerHeight
      }).length,
    )
    const expectedScene = mode === 'scroll' ? Math.max(1, inViewCount) : count
    await page.waitForFunction(
      ({ minScene }) => window.__cardLadder.sceneCount >= minScene,
      { timeout: 30_000 },
      { minScene: expectedScene },
    )
    await waitFrames(page, 4)

    await pauseAndDrain(page)
    const before = await snapshot(page, cdp)
    await page.evaluate(() => {
      window.passTimer.paused = false
    })
    const t0 = performance.now()
    let extra = {}

    if (mode === 'active') {
      await waitFrames(page, ACTIVE_FRAMES)
      extra = { units: ACTIVE_FRAMES }
    } else if (mode === 'scroll') {
      const maxScroll = await page.evaluate(() => Math.max(0, document.documentElement.scrollHeight - window.innerHeight))
      assert.ok(maxScroll > 0, `scroll N=${count} must have scrollHeight > innerHeight`)
      for (let i = 1; i <= SCROLL_STEPS; i++) {
        const y = maxScroll > 0 ? Math.round((maxScroll * i) / SCROLL_STEPS) : 0
        await page.evaluate((top) => {
          window.scrollTo({ top, behavior: 'instant' })
        }, y)
        await waitFrames(page, 1)
      }
      extra = { units: SCROLL_STEPS, maxScroll }
    } else {
      const rect = await page.evaluate(() => {
        const r = window.__cardLadder.card0Rect()
        return r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null
      })
      assert.ok(rect && rect.width > 0 && rect.height > 0, 'card0 rect must be measurable')
      for (let i = 0; i < HOVER_MOVES; i++) {
        const t = (i % 10) / 9
        const x = rect.left + 20 + t * (rect.width - 40)
        const y = rect.top + rect.height - 26
        await page.mouse.move(x, y)
        await waitFrames(page, 1)
      }
      extra = { units: HOVER_MOVES }
    }

    const wallMs = performance.now() - t0
    await pauseAndDrain(page)
    const after = await snapshot(page, cdp)
    const sceneEnd = await page.evaluate(() => window.__cardLadder.sceneCount)
    const delta = deltaOf(before, after, wallMs)
    assert.deepEqual(errors, [], `round ${round} ${mode} N=${count} logged errors: ${errors.join(' | ')}`)
    assert.equal(delta.untimed, 0, `round ${round} ${mode} N=${count} had ${delta.untimed} untimed render passes`)
    if (delta.frames > 0) assert.equal(delta.timed, true, `round ${round} ${mode} N=${count} ran untimed GPU frames`)
    return {
      round,
      count,
      mode,
      sceneEnd,
      ...extra,
      ...delta,
      gpuMsPerUnit: extra.units > 0 ? delta.passMs / extra.units : 0,
      gpuMsPerFrame: delta.frames > 0 ? delta.passMs / delta.frames : 0,
      taskMsPerUnit: extra.units > 0 ? delta.taskMs / extra.units : 0,
      submitsPerUnit: extra.units > 0 ? delta.submits / extra.units : 0,
      elemsPerUnit: extra.units > 0 ? delta.elemsFromPoint / extra.units : 0,
    }
  } finally {
    await page.close()
  }
}

function fmt(stat, digits = 2) {
  return `${stat.median.toFixed(digits)} [${stat.min.toFixed(digits)}..${stat.max.toFixed(digits)}]`
}

await mkdir(path.dirname(outFile), { recursive: true })
await build({
  configFile: false,
  root: here,
  logLevel: 'warn',
  esbuild: { jsx: 'automatic' },
  build: { outDir: siteDir, emptyOutDir: true, target: 'esnext', chunkSizeWarningLimit: 5000 },
})
const server = await preview({
  configFile: false,
  root: here,
  logLevel: 'warn',
  build: { outDir: siteDir },
  preview: { host: '127.0.0.1', port: 0 },
})
const port = server.httpServer.address().port
const baseUrl = `http://127.0.0.1:${port}`

let browser
const rows = []
try {
  browser = await launchChrome({
    executablePath: requireChrome(),
    headless: 'new',
    args: [...CAPTURE_CHROME_ARGS, '--window-size=1280,820'],
  })
  for (let round = 0; round < rounds; round++) {
    const order = round % 2 === 1 ? [...counts].reverse() : counts
    for (const count of order) {
      for (const mode of modes) {
        const row = await measureCase(browser, baseUrl, round, count, mode)
        rows.push(row)
        console.log(
          `r${round} ${mode.padEnd(6)} N=${String(count).padStart(2)} ` +
          `frames=${String(row.frames).padStart(3)} gpu=${row.gpuMsPerUnit.toFixed(3)}ms/u ` +
          `task=${row.taskMsPerUnit.toFixed(3)}ms/u submits=${row.submitsPerUnit.toFixed(2)}/u ` +
          `elems=${row.elemsPerUnit.toFixed(2)}/u layout=${row.layoutCount} recalc=${row.recalcCount}`,
        )
      }
    }
  }
} finally {
  await browser?.close()
  await server.close()
}

const summary = []
for (const mode of modes) {
  for (const count of counts) {
    const group = rows.filter((row) => row.mode === mode && row.count === count)
    summary.push({
      mode,
      count,
      rounds: group.length,
      frames: stats(group.map((row) => row.frames)),
      gpuMsPerUnit: stats(group.map((row) => row.gpuMsPerUnit)),
      gpuMsPerFrame: stats(group.map((row) => row.gpuMsPerFrame)),
      taskMsPerUnit: stats(group.map((row) => row.taskMsPerUnit)),
      scriptMsPerUnit: stats(group.map((row) => row.scriptMs / row.units)),
      submitsPerUnit: stats(group.map((row) => row.submitsPerUnit)),
      elemsPerUnit: stats(group.map((row) => row.elemsPerUnit)),
      layoutCount: stats(group.map((row) => row.layoutCount)),
      recalcCount: stats(group.map((row) => row.recalcCount)),
      passMsTotal: stats(group.map((row) => row.passMs)),
    })
  }
}

console.log('\nSummary (median [min..max]):')
console.log('mode   |  N | gpu ms/unit        | task ms/unit       | submits/u          | elems/u            | layout             | recalc')
for (const s of summary) {
  console.log(
    `${s.mode.padEnd(6)} | ${String(s.count).padStart(2)} | ` +
    `${fmt(s.gpuMsPerUnit, 3).padEnd(18)} | ${fmt(s.taskMsPerUnit, 3).padEnd(18)} | ` +
    `${fmt(s.submitsPerUnit, 2).padEnd(18)} | ${fmt(s.elemsPerUnit, 2).padEnd(18)} | ` +
    `${fmt(s.layoutCount, 0).padEnd(18)} | ${fmt(s.recalcCount, 0)}`,
  )
}
console.log(
  '\nLimits: synthetic identical cards (text + 1 button, no video/finishes/shadows/blur); ' +
  'one machine and Chrome build; passMs adds each frame\'s BigInt active-interval union ' +
  '(leaves out idle gaps, uploads, copies, CPU work, presentation, and cross-frame overlap); ' +
  'scroll uses 320 px overscan (min-height 2080px), active/hover use overscan=-1.',
)

await writeFile(outFile, JSON.stringify({ counts, rounds, modes, viewport: VIEWPORT, rows, summary }, null, 2))
console.log(`wrote ${outFile}`)
