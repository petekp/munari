// gate:handoff-fidelity — fails on any visible change when a Surface moves
// between the page and the scene.
//
// The law: across a handoff the user sees the same pixels. The last page frame
// before the hold changes must equal each of the next WINDOW page frames over
// the Surface's ink box (its box plus the outlines and shadows the page paints),
// in both directions, on both capture engines, at device scale 1 and 2. A
// differing pixel fails unless an exception rule accepts it (exceptionRules.ts,
// each from a decision entry) or a decision grants its handoff an allowance
// (allowance.ts).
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
import { installMovingInk } from './movingInk.ts'
import { platformRecorder } from './recorders.mjs'
import { compareFrames } from './compareFrames.mjs'
import { cornerRampMask } from './cornerRamp.ts'
import { selectionEdgeMask } from './selectionEdge.ts'
import { judgeFrame } from './pixelJudge.ts'
import { judgeFault } from './faultVerdict.ts'
import { recordAttempts, reportFields } from './recordAttempts.ts'
import { listRegressions, readReport } from './regressionReport.mjs'
import { REPORT_FORMAT, tallyReport } from './report.ts'
import { reportRow } from './handoffLines.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'
import { RUN_ON_FRAMES, measureTravel } from './runOn.ts'
import { measureRunOn, measureStop, readStrips } from './pageReadings.mjs'
import { describeRunContext, describeVerdict, readAdapter, readBrowserAdapter, readCaptureStorage, sameVerdict, verdictFor, watchCaptureStorage } from './runContext.mjs'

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
for (const kase of cases)
  for (const engine of kase.engines ?? []) if (!ENGINES.includes(engine)) throw new Error(`Case ${kase.name} names engine ${engine}; known: ${ENGINES.join(', ')}`)

// ── one recording ──────────────────────────────────────────────────────────

// Each page's adapter is read again as the page closes, after its recording
// or its failed start, so the gate's own requestAdapter() call never runs
// while the scene it measures starts, and a run whose adapter changes stops.
async function closeReadingAdapter(opened) {
  const pageAdapter = await readAdapter(opened.page).catch(() => undefined)
  await opened.close().catch(() => {})
  if (pageAdapter !== undefined) adapter = sameVerdict(adapter, pageAdapter)
}

async function openCase(browser, recorder, kase, engine, base) {
  const opened = await recorder.openPage(browser)
  const { page } = opened
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.setDefaultTimeout(WAIT_MS)
  await page.evaluateOnNewDocument(watchCaptureStorage)
  if (kase.media) await page.emulateMediaFeatures(kase.media)
  try {
    await page.goto(kase.url(base, engine), { waitUntil: 'load' })
    if (engine === 'native' && strict) {
      const capable = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
      assert.equal(capable, true, 'STRICT_CAPABILITY=1 requires html-in-canvas (CanvasDrawElement)')
    }
    await kase.ready(page, WAIT_MS)
  } catch (error) {
    await closeReadingAdapter(opened)
    throw new Error(`${error instanceof Error ? error.message : String(error)}${errors.length ? `; page errors: ${errors.join(' | ')}` : ''}`)
  }
  return { ...opened, errors }
}

// A page that throws fails its recording at once, refused or not: the
// exception is a result, and recording again could hide it.
class PageError extends Error {
  constructor(errors, cause) { super(`the page threw: ${errors.join(' | ')}`, { cause }) }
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
    await page.evaluate(installMovingInk)
    const marker = await page.evaluateHandle(installHoldMarker, { freezeFrames: FREEZE_FRAMES, exclude: kase.exclude, include: kase.include ?? [], scaled: kase.scaled ?? [], transformed: kase.transformed ?? [] })
    const rampMask = await page.evaluateHandle(`(${cornerRampMask})`)
    const edgeMask = await page.evaluateHandle(`(${selectionEdgeMask})`)
    const frameJudge = await page.evaluateHandle(`(${judgeFrame})`)
    const travel = await page.evaluateHandle(`(${measureTravel})`)
    // A software run never judges run-on, and measuring it refuses a landing
    // too near the end of the moving content's iteration (decisions.md #112).
    const measuresRunOn = kase.runOn && verdictFor(adapter) === 'pixels'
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
      const recorded = await opened.record(drive, WINDOW + 4, async (capture) => {
        const changes = await page.evaluate(() => window.__handoffHoldMarker.changes)
        const readings = await readStrips(page, capture.frames)
        const window = kase.window ?? WINDOW
        const planned = planHandoffs(readings, changes.length, window + (measuresRunOn ? RUN_ON_FRAMES : 0))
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
          const compared = await compareFrames(page, {
            reference: capture.frames[handoff.reference].data,
            compared: handoff.compared.slice(0, window).map((index) => capture.frames[index].data),
            region,
            excluded: landed.flatMap((change) => change.excluded),
            highlight,
            masks: {
              rounded,
              afterCaret: landed.flatMap((change) => change.afterCaret),
              selected,
              scaled: landed.flatMap((change) => change.scaled),
              transformed: landed.flatMap((change) => change.transformed),
              moving: landed.flatMap((change) => change.moving),
            },
            rampMask,
            edgeMask,
            frameJudge,
          })
          const judged = { label, direction: handoff.direction, held: landed.at(-1).held, rounded, selected, ...compared }
          if (measuresRunOn && handoff.direction === 'scene-to-page') judged.runOn = await measureRunOn(page, travel, capture.frames, readings, handoff, landed)
          if (measuresRunOn && handoff.direction === 'page-to-scene') judged.stop = await measureStop(page, travel, capture.frames, readings, handoff, landed)
          handoffs.push(judged)
        }
        return handoffs
      })
      if (errors.length) throw new PageError(errors)
      return recorded
    } finally {
      await marker.evaluate((scope) => scope.dispose()).catch(() => {})
      await marker.dispose()
    }
  } catch (error) {
    throw errors.length && !(error instanceof PageError) ? new PageError(errors, error) : error
  } finally {
    captureStorage = await readCaptureStorage(page).catch(() => 'unread')
    await closeReadingAdapter(opened)
  }
}

// ── the run ────────────────────────────────────────────────────────────────

const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 }, plugins: [handoffFixturePlugin, sourcePatchPlugin('handoff-fidelity', sourcePatches, () => ({ fault }))] })
await server.listen()
const base = server.resolvedUrls?.local[0]
assert(base, 'Vite did not start')
const recorder = platformRecorder()
const rows = []
let browserVersion = 'an unknown browser'
let adapter
let captureStorage
try {
  for (const density of DENSITIES) {
    const args = [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', `--force-device-scale-factor=${density}`,
      '--window-size=800,600', '--hide-scrollbars', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      ...(process.env.CI ? ['--no-sandbox'] : [])]
    const browser = await recorder.launch(args)
    browserVersion = await browser.version()
    try {
      adapter = sameVerdict(adapter, await readBrowserAdapter(browser, recorder, base))
      for (const kase of cases) {
        for (const engine of kase.engines ?? ENGINES) {
          const name = `${kase.name} ${engine} dpr${density}`
          if (only && !only.test(name)) continue
          if (shard && dealt++ % shard.count !== shard.index) continue
          const started = performance.now()
          captureStorage = 'unread'
          const attempted = await recordAttempts(() => recordCase(browser, recorder, kase, engine, base), ATTEMPTS, (line) => console.log(`[handoff-fidelity] ${name}: ${line}`))
          rows.push({ name, kase: kase.name, entry: kase.entry, engine, density, steps: kase.steps.map((step) => step.name), seconds: Math.round((performance.now() - started) / 100) / 10, captureStorage, ...reportFields(attempted) })
          reportRow(rows.at(-1), kase.allowed, outDir, verdictFor(adapter))
        }
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}


const verdict = verdictFor(adapter)
const written = { format: REPORT_FORMAT, fault, verdict, window: WINDOW, motionWindow: 1, recorder: recorder.name, browser: browserVersion, adapter: adapter ?? null, rows }
writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(written, null, 2))
const tally = tallyReport(rows, verdict)
console.log(`\n[handoff-fidelity] ${tally.recordings} recordings, ${tally.unrecorded} not recorded, ${tally.refused} of them refused (${tally.refusedAttempts} refused attempts); ${tally.handoffs} handoffs recorded, ${tally.failing} failing; report and frames in ${outDir}`)
console.log(describeRunContext({ browser: browserVersion, adapter, rows }))
console.log(describeVerdict(verdict))
if (rows.length === 0) throw new Error('No case matched; nothing was verified')

if (fault) {
  if (verdict === 'recording') throw new Error(`Fault ${fault} needs pixel verdicts, and this run had a software adapter`)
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
  process.exitCode = tally.failing === 0 && tally.unrecorded === 0 ? 0 : 1
  // Printed last, so a run that fails rows nobody meant to touch says so
  // where its output ends.
  if (listRegressions(written, { root: ROOT, previous }) > 0) process.exitCode = 1
}
