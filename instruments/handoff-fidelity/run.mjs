// gate:handoff-fidelity — fails on any visible change when a Surface moves
// between the page and the scene.
//
// The law: across a handoff the user sees the same pixels. The last page frame
// before the hold changes must equal each of the next WINDOW page frames over
// the Surface's ink box (its box plus the outlines and shadows the page paints),
// in both directions, on both capture engines, at device scale 1 and 2. Any
// differing pixel fails; there is no tolerance.
//
// The fault this gate exists for: the seam prototype's focus ring dropped from
// 1,280 dark pixels to 0 in the lifting frame, and a form at a fractional
// offset smeared its ring (1,006 against 1,280 px), while every gate passed
// (additive-prototypes, 2026-12). Pixel checks before this one compared a
// single still or allowed a channel tolerance.
//
// Evidence: every page frame in each window must be recorded (handoffPlan.ts),
// or the recording is refused and recorded again (recordAttempts.ts). Frame timestamps stand still
// from each press and performance.now from the first reading in the frame
// callback that changed the hold, until the window after the change ends, so motion a scene times by either waits; CSS animations and the compositor do not. A
// lab scene whose motion starts at the handoff is judged on its first frame
// only (cases.mjs), and a scene that changes its look on purpose at a handoff
// fails here by design.
//
// The gate's Vite server applies a fault's patches; the browser loads with no
// request interception. Interception stalled the lamp's relief worker on its
// module imports in 7 of 36 hosted-runner loads, 0 of 12 without it
// (paired-capture, 2026-12-05).
//
// Environment:
//   STRICT_CAPABILITY=1          html-in-canvas must be available
//   HANDOFF_FIDELITY_ONLY=<re>   run only the cases whose name matches
//   HANDOFF_FIDELITY_SHARD=<k>/<n> run the kth of n shares of the recordings,
//                                dealt in turn, so n runs cover each once
//   HANDOFF_FIDELITY_FAULT=<f>   serve a deliberate fault (sourcePatches.mjs);
//                                passes only if every handoff the fault names fails
//                                here and passed in the clean report
//   HANDOFF_FIDELITY_CLEAN=<file> the report.json (or its directory) of a run
//                                without the fault; required with HANDOFF_FIDELITY_FAULT
//   HANDOFF_FIDELITY_CPU_THROTTLE=<rate> slow the page's main thread (macOS only)
//   HANDOFF_FIDELITY_OUT=<dir>   where the report and the failing frames go
//   HANDOFF_FIDELITY_PREVIOUS=<file> the report.json (or its directory) to list
//                                regressions against, or an empty file for none;
//                                by default this checkout's baseline,
//                                which each run without a fault updates
//                                (regressions.ts)

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'vite'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { fixtureCases, sceneCases, settleFrames } from './cases.mjs'
import { handoffFixturePlugin } from './fixturePlugin.mjs'
import { planHandoffs } from './handoffPlan.ts'
import { installHoldMarker } from './holdMarker.ts'
import { installPageInk } from './pageInk.ts'
import { platformRecorder } from './recorders.mjs'
import { compareFrames, TRANSFORMED_LEVELS } from './compareFrames.mjs'
import { cornerRampMask } from './cornerRamp.ts'
import { SELECTION_EDGE_LEVELS, selectionEdgeMask } from './selectionEdge.ts'
import { judgeFrame } from './pixelJudge.ts'
import { judgeFault } from './faultVerdict.ts'
import { recordAttempts, reportFields } from './recordAttempts.ts'
import { listRegressions, readReport } from './regressionReport.mjs'
import { handoffPassed } from './report.ts'
import { allowanceFor } from './allowance.ts'
import { faults, sourcePatches } from './sourcePatches.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
// The first frames the other presenter shows: a copy that lands late, or a
// lifting copy that differs from the scene's own, shows within these frames.
const WINDOW = 6
const FREEZE_FRAMES = WINDOW + 2
const SETTLE_FRAMES = 30
const ATTEMPTS = 3
// A hosted Linux runner renders in software; a capture took 5-10 s there
// (paired-capture/sourcePatches.mjs, 2026-12-03).
const WAIT_MS = process.platform === 'linux' ? 60_000 : 20_000
const ENGINES = ['native', 'snapdom']
// Each exception the report states: its pixel count, excepted and failing
// tallies, what it covers, and its levels (motion's vary by speed).
const EXCEPTIONS = [
  ['rampPixels', 'rampExcepted', 'onRamp', 'corner ramp px', 1],
  ['caretPixels', 'caretExcepted', 'afterField', 'px after the focused field', 1],
  ['edgePixels', 'edgeExcepted', 'onEdge', 'selection edge px', SELECTION_EDGE_LEVELS],
  ['scaledPixels', 'scaledExcepted', 'onScaled', 'scaled image px', 1],
  ['transformedPixels', 'transformedExcepted', 'onTransformed', 'transformed px', TRANSFORMED_LEVELS],
  ['motionPixels', 'motionExcepted', 'onMotion', 'moving px'],
]
const DENSITIES = [1, 2]

const strict = process.env.STRICT_CAPABILITY === '1'
const fault = process.env.HANDOFF_FIDELITY_FAULT || null
if (fault && !Object.hasOwn(faults, fault)) throw new Error(`Unknown fault ${fault}; known: ${Object.keys(faults).join(', ')}`)
const cleanPath = process.env.HANDOFF_FIDELITY_CLEAN || null
if (fault && !cleanPath) throw new Error('A fault run needs HANDOFF_FIDELITY_CLEAN, the report.json of a run without the fault')
const clean = fault ? readReport(cleanPath)?.report : null
if (fault && !clean) throw new Error(`HANDOFF_FIDELITY_CLEAN (${cleanPath}) is empty`)
// Read before recording, so a report this run overwrites is compared as it was.
const previous = !fault && process.env.HANDOFF_FIDELITY_PREVIOUS ? readReport(process.env.HANDOFF_FIDELITY_PREVIOUS) : undefined
const only = process.env.HANDOFF_FIDELITY_ONLY ? new RegExp(process.env.HANDOFF_FIDELITY_ONLY) : null
const shardSpec = process.env.HANDOFF_FIDELITY_SHARD || null
const shardMatch = shardSpec ? /^(\d+)\/(\d+)$/.exec(shardSpec) : null
const shard = shardMatch ? { index: Number(shardMatch[1]) - 1, count: Number(shardMatch[2]) } : null
if (shardSpec && !(shard && shard.index >= 0 && shard.index < shard.count)) throw new Error(`HANDOFF_FIDELITY_SHARD must be k/n with 1 <= k <= n; got ${shardSpec}`)
let dealt = 0
const outDir = process.env.HANDOFF_FIDELITY_OUT || path.join(os.tmpdir(), `handoff-fidelity-${Date.now()}`)
mkdirSync(outDir, { recursive: true })

const cases = [...fixtureCases(), ...sceneCases()]

// ── in-page pixel work ─────────────────────────────────────────────────────

async function readStrips(page, frames) {
  const readings = []
  for (const frame of frames) {
    readings.push(await page.evaluate(async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('No 2D context to read a recorded image')
      context.drawImage(image, 0, 0)
      const scaleX = image.width / innerWidth
      const scaleY = image.height / innerHeight
      return { pageFrame: window.__screencastClock.read(context, scaleX, scaleY), hold: window.__handoffHoldMarker.read(context, scaleX, scaleY) }
    }, frame.data))
  }
  return readings
}

// ── one recording ──────────────────────────────────────────────────────────

async function openCase(browser, recorder, kase, engine, base) {
  const opened = await recorder.openPage(browser)
  const { page } = opened
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.setDefaultTimeout(WAIT_MS)
  if (kase.media) await page.emulateMediaFeatures(kase.media)
  await page.goto(kase.url(base, engine), { waitUntil: 'load' })
  if (engine === 'native' && strict) {
    const capable = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
    assert.equal(capable, true, 'STRICT_CAPABILITY=1 requires html-in-canvas (CanvasDrawElement)')
  }
  await kase.ready(page, WAIT_MS)
  return { ...opened, errors }
}

async function recordCase(browser, recorder, kase, engine, base) {
  const opened = await openCase(browser, recorder, kase, engine, base)
  const { page, errors } = opened
  try {
    const labels = []
    const holdState = () => page.evaluate(() => ({ held: window.__handoffHoldMarker.held(), changes: window.__handoffHoldMarker.changes.map((change) => change.held) }))
    // Each hold change an action caused is labeled with the step and the way
    // it went; an action that caused none moved nothing between the
    // presenters, which is a failure.
    const act = async (step, action) => {
      const before = await holdState()
      await action()
      const after = await holdState()
      const caused = after.changes.slice(before.changes.length)
      if (caused.length === 0) throw new Error(`${step} made no hold change`)
      let held = before.held
      const directions = caused.map((next) => {
        const direction = next > held ? 'page-to-scene' : 'scene-to-page'
        held = next
        return direction
      })
      directions.forEach((direction, i) => {
        const same = directions.filter((other) => other === direction).length
        const nth = directions.slice(0, i + 1).filter((other) => other === direction).length
        labels[before.changes.length + i] = same === 1 ? `${step} ${direction}` : `${step} ${direction} (${nth} of ${same})`
      })
    }
    await page.evaluate(installPageInk)
    const marker = await page.evaluateHandle(installHoldMarker, { freezeFrames: FREEZE_FRAMES, exclude: kase.exclude, include: kase.include ?? [], scaled: kase.scaled ?? [], transformed: kase.transformed ?? [] })
    const rampMask = await page.evaluateHandle(`(${cornerRampMask})`)
    const edgeMask = await page.evaluateHandle(`(${selectionEdgeMask})`)
    const frameJudge = await page.evaluateHandle(`(${judgeFrame})`)
    try {
      const drive = async () => {
        for (const step of kase.steps) {
          await step.prepare?.(page)
          await settleFrames(page, SETTLE_FRAMES)
          const moves = (step.startsInScene ? [step.toPage, step.toScene] : [step.toScene, step.toPage]).filter(Boolean)
          for (const move of moves) {
            await marker.evaluate((scope) => scope.press())
            await act(step.name, async () => {
              await move(page, WAIT_MS)
              await settleFrames(page, SETTLE_FRAMES)
            })
          }
        }
      }
      return await opened.record(drive, WINDOW + 4, async (capture) => {
        const changes = await page.evaluate(() => window.__handoffHoldMarker.changes)
        const readings = await readStrips(page, capture.frames)
        const planned = planHandoffs(readings, changes.length, kase.window ?? WINDOW)
        const labeled = planned.map((handoff) => {
          const landed = changes.slice(handoff.firstChange - 1, handoff.change)
          const label = [...new Set(landed.map((_, i) => labels[handoff.firstChange - 1 + i] ?? `change ${handoff.firstChange + i}`))].join(' + ')
          return { ...handoff, landed, label }
        })
        const stepOf = (label) => {
          const steps = new Set(label.split(' + ').map((part) => part.split(' ')[0]))
          return steps.size === 1 ? [...steps][0] : null
        }
        // The last page frame before the step's first lift.
        const pageFrameBefore = (stepName) => {
          const handoff = labeled.find((other) => stepOf(other.label) === stepName && other.direction === 'page-to-scene')
          if (!handoff) throw new Error(`No ${stepName} lift to take the page frame from; recorded: ${labeled.map((other) => other.label).join('; ')}`)
          return capture.frames[handoff.reference].data
        }
        const handoffs = []
        for (const { landed, label, ...handoff } of labeled) {
          const regions = landed.map((change) => change.region).filter(Boolean)
          if (regions.length === 0) throw new Error(`Hold change ${handoff.change} has no region`)
          const region = regions.reduce((a, b) => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }))
          const step = kase.steps.find((candidate) => candidate.name === stepOf(label))
          const exceptsHighlight = step?.highlightExcepted?.engines.includes(engine) ?? false
          const highlight = exceptsHighlight
            ? { selected: pageFrameBefore(step.name), unselected: pageFrameBefore(step.highlightExcepted.without), landing: handoff.direction === 'scene-to-page' }
            : null
          const rounded = landed.flatMap((change) => change.rounded)
          const selected = landed.flatMap((change) => change.selected)
          const compared = await compareFrames(page, capture.frames[handoff.reference].data,
            handoff.compared.map((index) => capture.frames[index].data), region, landed.flatMap((change) => change.excluded), highlight,
            rounded, rampMask, frameJudge, landed.flatMap((change) => change.afterCaret), selected, edgeMask, landed.flatMap((change) => change.scaled), landed.flatMap((change) => change.transformed), landed.flatMap((change) => change.moving))
          handoffs.push({ label, direction: handoff.direction, held: landed.at(-1).held, rounded, selected, ...compared })
        }
        return handoffs
      })
    } finally {
      await marker.evaluate((scope) => scope.dispose()).catch(() => {})
      await marker.dispose()
    }
  } finally {
    if (errors.length) console.error(`[handoff-fidelity] ${kase.name} page errors:`, errors)
    await opened.close()
  }
}

// ── the run ────────────────────────────────────────────────────────────────

const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 }, plugins: [handoffFixturePlugin, sourcePatchPlugin('handoff-fidelity', sourcePatches, () => ({ fault }))] })
await server.listen()
const base = server.resolvedUrls?.local[0]
assert(base, 'Vite did not start')
const recorder = platformRecorder()
const rows = []
try {
  for (const density of DENSITIES) {
    const args = [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', `--force-device-scale-factor=${density}`,
      '--window-size=800,600', '--hide-scrollbars', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      ...(process.env.CI ? ['--no-sandbox'] : [])]
    const browser = await recorder.launch(args)
    try {
      for (const kase of cases) {
        for (const engine of ENGINES) {
          const name = `${kase.name} ${engine} dpr${density}`
          if (only && !only.test(name)) continue
          if (shard && dealt++ % shard.count !== shard.index) continue
          const started = performance.now()
          const attempted = await recordAttempts(() => recordCase(browser, recorder, kase, engine, base), ATTEMPTS, (line) => console.log(`[handoff-fidelity] ${name}: ${line}`))
          rows.push({ name, kase: kase.name, entry: kase.entry, engine, density, steps: kase.steps.map((step) => step.name), seconds: Math.round((performance.now() - started) / 100) / 10, ...reportFields(attempted) })
          report(rows.at(-1), kase.allowed)
        }
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}

function report(row, allowed) {
  if (row.error) {
    console.log(`FAIL ${row.name}: ${row.error}`)
    return
  }
  for (const [index, handoff] of row.handoffs.entries()) {
    const worst = handoff.results.reduce((best, result, i) => (result.pixels > (best?.pixels ?? -1) ? { ...result, frame: i + 1 } : best), null)
    handoff.worst = worst
    const allowance = handoff.allowance = allowanceFor(allowed, row.engine, row.density, handoff.label)
    const verdict = handoffPassed(handoff) ? 'pass' : 'FAIL'
    const excepted = handoff.highlightPixels === 0 ? '; the page showed no selection before the lift'
      : worst.excepted ? `; ${worst.excepted} px of selection highlight excepted` : ''
    const notes = EXCEPTIONS.filter(([pixels]) => handoff[pixels]).map(([pixels, excepted, failing, what, levels = handoff.motionLevels]) =>
      `; ${worst[excepted]} of ${handoff[pixels]} ${what} excepted at delta ${levels === 1 ? 1 : `${levels} or less`}, ${worst[failing]} differing px there`).join('')
    console.log(`${verdict} ${row.name} ${handoff.label}: worst frame ${worst.frame} of ${handoff.results.length}, ${worst.pixels} px differ (max channel delta ${worst.maxDelta})${excepted}${notes}${allowance ? `; allowed ${allowance.pixels ?? 'any'} px at delta ${allowance.levels} or less (decisions.md #${allowance.decision})` : ''}`)
    if (handoff.evidence) {
      // Numbered, because a case can repeat a step and its label.
      const file = path.join(outDir, `${row.name.replaceAll(/[^a-z0-9]+/gi, '-')}-${index + 1}-${handoff.label.replaceAll(' ', '-')}.png`)
      writeFileSync(file, Buffer.from(handoff.evidence, 'base64'))
      handoff.evidence = path.relative(outDir, file)
    }
  }
}

const written = { fault, window: WINDOW, motionWindow: 1, recorder: recorder.name, rows }
writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(written, null, 2))
const failing = rows.flatMap((row) => row.error ? [{ row, label: 'recording' }] : row.handoffs.filter((handoff) => !handoffPassed(handoff)).map((handoff) => ({ row, label: handoff.label })))
const refusals = rows.reduce((sum, row) => sum + row.refusals.length, 0)
console.log(`\n[handoff-fidelity] ${rows.length} recordings, ${rows.reduce((sum, row) => sum + (row.handoffs?.length ?? 0), 0)} handoffs, ${failing.length} failing, ${rows.filter((row) => row.refused).length} refused (${refusals} refused attempts); report and frames in ${outDir}`)
if (rows.length === 0) throw new Error('No case matched; nothing was verified')

if (fault) {
  const { entries, engines } = faults[fault]
  const { reached, missed, unrecorded, notClean } = judgeFault(faults[fault], { fault, window: WINDOW, rows }, clean)
  if (reached === 0) throw new Error(`No recording used an entry and engine fault ${fault} reaches (${entries.join(', ')}; ${engines.join(', ')})`)
  const caught = missed.length === 0 && unrecorded.length === 0 && notClean.length === 0
  console.log(`[handoff-fidelity] fault ${fault} (${faults[fault].about}): ${caught ? 'every named handoff passed clean and failed here' : 'not shown caught'}`)
  if (missed.length > 0) console.log(`  no failing handoff: ${missed.join('; ')}`)
  if (unrecorded.length > 0) console.log(`  not recorded: ${unrecorded.join('; ')}`)
  if (notClean.length > 0) console.log(`  not passing in the clean report, so the fault cannot be judged there: ${notClean.join('; ')}`)
  process.exitCode = caught ? 0 : 1
} else {
  process.exitCode = failing.length === 0 ? 0 : 1
  // Printed last, so a run that fails rows nobody meant to touch says so
  // where its output ends.
  if (listRegressions(written, { root: ROOT, previous }) > 0) process.exitCode = 1
}
