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
// or the recording is retried and then refused. performance.now and frame
// timestamps stand still for the window after each hold change, so motion a
// scene times by either waits; CSS animations and the compositor do not. A
// lab scene whose motion starts at the handoff is judged on its first frame
// only (cases.mjs), and a scene that changes its look on purpose at a handoff
// fails here by design.
//
// Environment:
//   STRICT_CAPABILITY=1          html-in-canvas must be available
//   HANDOFF_FIDELITY_ONLY=<re>   run only the cases whose name matches
//   HANDOFF_FIDELITY_FAULT=<f>   serve a deliberate fault (sourcePatches.mjs);
//                                passes only if every handoff the fault names fails
//                                here and passed in the clean report
//   HANDOFF_FIDELITY_CLEAN=<file> the report.json of a run without the fault;
//                                required with HANDOFF_FIDELITY_FAULT
//   HANDOFF_FIDELITY_OUT=<dir>   where the report and the failing frames go
//   HANDOFF_FIDELITY_PREVIOUS=<file> the report.json to list regressions
//                                against; by default this checkout's baseline,
//                                which each run without a fault updates
//                                (regressions.ts)

import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'vite'
import { applySourcePatches, patchesForFile } from '../sourcePatches.mjs'
import { IncompleteScreencastError } from '../screencastCoverage.ts'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { fixtureCases, sceneCases, settleFrames } from './cases.mjs'
import { handoffFixturePlugin } from './fixturePlugin.mjs'
import { planHandoffs } from './handoffPlan.ts'
import { installHoldMarker } from './holdMarker.ts'
import { platformRecorder } from './recorders.mjs'
import { judgeFault } from './faultVerdict.ts'
import { listRegressions } from './regressionReport.mjs'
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
const DENSITIES = [1, 2]

const strict = process.env.STRICT_CAPABILITY === '1'
const fault = process.env.HANDOFF_FIDELITY_FAULT || null
if (fault && !Object.hasOwn(faults, fault)) throw new Error(`Unknown fault ${fault}; known: ${Object.keys(faults).join(', ')}`)
const cleanPath = process.env.HANDOFF_FIDELITY_CLEAN || null
if (fault && !cleanPath) throw new Error('A fault run needs HANDOFF_FIDELITY_CLEAN, the report.json of a run without the fault')
const clean = fault ? JSON.parse(readFileSync(cleanPath, 'utf8')) : null
const only = process.env.HANDOFF_FIDELITY_ONLY ? new RegExp(process.env.HANDOFF_FIDELITY_ONLY) : null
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

async function compareFrames(page, reference, compared, region, excluded) {
  return page.evaluate(async (reference, compared, region, excluded) => {
    const decode = async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('No 2D context to read a recorded image')
      context.drawImage(image, 0, 0)
      return { canvas, context, width: image.width, height: image.height }
    }
    const before = await decode(reference)
    const scaleX = before.width / innerWidth
    const scaleY = before.height / innerHeight
    const box = (rect) => ({
      left: Math.max(0, Math.floor(rect.left * scaleX)),
      top: Math.max(0, Math.floor(rect.top * scaleY)),
      right: Math.min(before.width, Math.ceil(rect.right * scaleX)),
      bottom: Math.min(before.height, Math.ceil(rect.bottom * scaleY)),
    })
    const area = box(region)
    const width = area.right - area.left
    const height = area.bottom - area.top
    if (width <= 0 || height <= 0) throw new Error(`The handoff region ${JSON.stringify(region)} is outside the viewport`)
    const skip = new Uint8Array(width * height)
    for (const rect of excluded.map(box)) {
      for (let y = Math.max(rect.top, area.top); y < Math.min(rect.bottom, area.bottom); y++)
        for (let x = Math.max(rect.left, area.left); x < Math.min(rect.right, area.right); x++) skip[(y - area.top) * width + (x - area.left)] = 1
    }
    const base = before.context.getImageData(area.left, area.top, width, height).data
    const differs = (pixels, i) => {
      const o = i * 4
      return Math.max(Math.abs(base[o] - pixels[o]), Math.abs(base[o + 1] - pixels[o + 1]), Math.abs(base[o + 2] - pixels[o + 2]))
    }
    // Reference, compared frame, and the differing pixels in red, side by side.
    const evidenceSheet = (worst) => {
      const sheet = document.createElement('canvas')
      sheet.width = width * 3
      sheet.height = height
      const ink = sheet.getContext('2d')
      if (!ink) throw new Error('No 2D context for the evidence image')
      ink.drawImage(before.canvas, area.left, area.top, width, height, 0, 0, width, height)
      ink.drawImage(worst.after.canvas, area.left, area.top, width, height, width, 0, width, height)
      const mask = ink.createImageData(width, height)
      for (let i = 0; i < width * height; i++) {
        const o = i * 4
        const red = !skip[i] && differs(worst.pixels, i) > 0
        mask.data[o] = 255
        mask.data[o + 1] = red ? 0 : 255
        mask.data[o + 2] = red ? 0 : 255
        mask.data[o + 3] = 255
      }
      ink.putImageData(mask, width * 2, 0)
      return sheet.toDataURL('image/png').slice('data:image/png;base64,'.length)
    }
    const results = []
    let worst = null
    for (const data of compared) {
      const after = await decode(data)
      const pixels = after.context.getImageData(area.left, area.top, width, height).data
      let count = 0
      let maxDelta = 0
      for (let i = 0; i < width * height; i++) {
        if (skip[i]) continue
        const delta = differs(pixels, i)
        if (delta === 0) continue
        count++
        if (delta > maxDelta) maxDelta = delta
      }
      results.push({ pixels: count, maxDelta })
      if (count > 0 && (!worst || count > worst.count)) worst = { count, after, pixels }
    }
    const evidence = worst ? evidenceSheet(worst) : null
    return { results, evidence, area: { ...area, width, height } }
  }, reference, compared, region, excluded)
}

// ── one recording ──────────────────────────────────────────────────────────

async function openCase(browser, recorder, kase, engine, base) {
  const opened = await recorder.openPage(browser)
  const { page } = opened
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.setDefaultTimeout(WAIT_MS)
  await page.setRequestInterception(true)
  page.on('request', async (request) => {
    const pathname = new URL(request.url()).pathname
    const servedFile = pathname.startsWith('/@fs/') ? pathname.slice('/@fs'.length) : path.join(ROOT, 'apps', 'lab', pathname)
    if (!fault || patchesForFile(sourcePatches, servedFile).length === 0) {
      await request.continue()
      return
    }
    try {
      const response = await fetch(request.url())
      assert(response.ok, `${request.url()} answered ${response.status}`)
      const body = applySourcePatches(sourcePatches, servedFile, await response.text(), { fault })
      await request.respond({ contentType: 'text/javascript', body })
    } catch (error) {
      errors.push(String(error))
      await request.abort()
    }
  })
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
    const marker = await page.evaluateHandle(installHoldMarker, { freezeFrames: FREEZE_FRAMES, exclude: kase.exclude, include: kase.include ?? [] })
    try {
      const drive = async () => {
        for (const step of kase.steps) {
          await step.prepare?.(page)
          await settleFrames(page, SETTLE_FRAMES)
          const moves = (step.startsInScene ? [step.toPage, step.toScene] : [step.toScene, step.toPage]).filter(Boolean)
          for (const move of moves) {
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
        const handoffs = []
        for (const handoff of planned) {
          const landed = changes.slice(handoff.firstChange - 1, handoff.change)
          const regions = landed.map((change) => change.region).filter(Boolean)
          if (regions.length === 0) throw new Error(`Hold change ${handoff.change} has no region`)
          const region = regions.reduce((a, b) => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) }))
          const compared = await compareFrames(page, capture.frames[handoff.reference].data,
            handoff.compared.map((index) => capture.frames[index].data), region, landed.flatMap((change) => change.excluded))
          const label = [...new Set(landed.map((_, i) => labels[handoff.firstChange - 1 + i] ?? `change ${handoff.firstChange + i}`))].join(' + ')
          handoffs.push({ label, direction: handoff.direction, held: landed.at(-1).held, ...compared })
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

const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 }, plugins: [handoffFixturePlugin] })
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
          let outcome = null
          for (let attempt = 1; attempt <= ATTEMPTS && !outcome; attempt++) {
            try {
              outcome = { handoffs: await recordCase(browser, recorder, kase, engine, base) }
            } catch (error) {
              const retry = error instanceof IncompleteScreencastError && attempt < ATTEMPTS
              console.log(`[handoff-fidelity] ${name}: attempt ${attempt} ${retry ? 'incomplete, retrying' : 'failed'}: ${error.message}`)
              if (!retry) outcome = { error: String(error.message ?? error) }
            }
          }
          rows.push({ name, kase: kase.name, entry: kase.entry, engine, density, ...outcome })
          report(rows.at(-1))
        }
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}

function report(row) {
  if (row.error) {
    console.log(`FAIL ${row.name}: ${row.error}`)
    return
  }
  for (const [index, handoff] of row.handoffs.entries()) {
    const worst = handoff.results.reduce((best, result, i) => (result.pixels > (best?.pixels ?? -1) ? { ...result, frame: i + 1 } : best), null)
    handoff.worst = worst
    const verdict = worst.pixels === 0 ? 'pass' : 'FAIL'
    console.log(`${verdict} ${row.name} ${handoff.label}: worst frame ${worst.frame} of ${handoff.results.length}, ${worst.pixels} px differ (max channel delta ${worst.maxDelta})`)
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
const failing = rows.flatMap((row) => row.error ? [{ row, label: 'recording' }] : row.handoffs.filter((handoff) => handoff.worst.pixels > 0).map((handoff) => ({ row, label: handoff.label })))
console.log(`\n[handoff-fidelity] ${rows.length} recordings, ${rows.reduce((sum, row) => sum + (row.handoffs?.length ?? 0), 0)} handoffs, ${failing.length} failing; report and frames in ${outDir}`)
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
  if (listRegressions(written, { root: ROOT, previousPath: process.env.HANDOFF_FIDELITY_PREVIOUS || null }) > 0) process.exitCode = 1
}
