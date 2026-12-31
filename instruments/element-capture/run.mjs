// probe:element-capture — does the shipped kept copy of a page element
// match the page, and does it refuse what it cannot match?
//
// Drives main.ts once per engine and device scale: takes the page's own
// pixels, then builds and captures every hostile target's copy with the
// shipped law (elementCopy.ts buildElementCopy) and compares the capture
// canvas with the page. It also checks that the page did not change while
// the copy was held. Deliberate faults run beside the law and must fail.
// The targets the law cannot match must be refused with their status codes.
// Copy build time, and the longest frame while a build runs, are measured
// once per scale. ENGINE_LIMITS lists the targets an engine itself draws
// differently from the page, whatever copy it is given.
//
// Every target runs a second time beside a sheet from another origin, whose
// rules script cannot read. There the copy must not write a ::first-line or
// ::first-letter rule the page does not have. With one on every block, 9
// targets differed at each scale under html-in-canvas (m5, 2026-12-29). The
// faults and build times use the first pass only.
//
// The run fails when a target the law builds differs from the page outside
// ENGINE_LIMITS, or matches inside it, when a refusal target builds or is
// refused with another code, when a fault goes undetected, when a build
// holds a frame past LONGEST_FRAME_MS, when the screenshot cuts off a target, when the native engine
// is missing under STRICT_CAPABILITY=1, or when the fixture's faces or image
// did not load.
//
// ELEMENT_CAPTURE_SCALES=1,2  ELEMENT_CAPTURE_ENGINES=html-in-canvas,snapdom
// ELEMENT_CAPTURE_NO_FLAG=1 launches Chrome without CanvasDrawElement, to see
// the native path a visitor without the flag gets. ELEMENT_CAPTURE_OUT names
// the directory for report.json and the evidence PNGs (page, capture,
// differing pixels, side by side).
// ELEMENT_CAPTURE_ONLY=<regular expression> picks targets.
//
// Limits: it compares the page viewport at 1:1, not a capture drawn through a
// scene, and each target at one page position (platform.md #52). Headless Chrome
// draws at 60 Hz. Build times leave out the engine's paint.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'

const here = import.meta.dirname
const ROOT = path.resolve(here, '../..')
const strict = process.env.STRICT_CAPABILITY === '1'
const noFlag = process.env.ELEMENT_CAPTURE_NO_FLAG === '1'
const SCALES = (process.env.ELEMENT_CAPTURE_SCALES ?? '1,2').split(',').map(Number)
const ENGINES = (process.env.ELEMENT_CAPTURE_ENGINES ?? 'html-in-canvas,snapdom').split(',')
const only = process.env.ELEMENT_CAPTURE_ONLY ? new RegExp(process.env.ELEMENT_CAPTURE_ONLY) : null
const outDir = process.env.ELEMENT_CAPTURE_OUT || path.join(os.tmpdir(), `element-capture-${Date.now()}`)
mkdirSync(outDir, { recursive: true })

// Targets no kept copy can match, and the code each is refused with.
const REFUSALS = [
  { target: 'zebra-row', code: 'table-part' },
  { target: 'list-item', code: 'counter-outside' },
  { target: 'cms-512', code: 'content-too-large' },
]
// Each must differ from the page wherever the shipped law matched it.
const FAULTS = [
  { target: 'webfonts', law: 'fault-drop-property', heldInner: false },
  { target: 'candidate-code', law: 'fault-shift-1px', heldInner: false },
  { target: 'width-213.5', law: 'fault-rounded-width', heldInner: false },
  { target: 'cms-visible', law: 'fault-precision', heldInner: false },
  { target: 'nested-outer', law: 'fault-held-inner', heldInner: true },
  { target: 'edge-half', law: 'fault-frame-at-box', heldInner: false },
  // The copy carries its root's own will-change and containment. snapDOM's
  // raster rounds them as the page does, as html-in-canvas does containment,
  // so only a layer on an ancestor checks the placement there.
  { target: 'layer-0.25', law: 'fault-layer-phase', heldInner: false, engines: ['html-in-canvas'] },
  { target: 'layer-0.75', law: 'fault-layer-phase', heldInner: false, engines: ['html-in-canvas'] },
  { target: 'layer-ancestor-0.25', law: 'fault-layer-phase', heldInner: false },
]

// snapDOM clones and restyles the copy it is given, so these differ under
// snapDOM with every copy law. Each records the pixels it differs on at each
// device scale (m2, Chrome 159, snapDOM 3.10.1, 2026-12-13). A count that
// changes fails the run: a regression inside a listed target shows as more
// pixels, and a fix is recorded rather than left as slack.
const ENGINE_LIMITS = {
  snapdom: {
    'list-ordinal': { pixels: { 1: 86, 2: 282 }, reason: 'snapDOM draws the copied item\'s marker without its ::marker color; the number matches' },
    'counter-own': { pixels: { 2: 89 }, reason: 'at DPR 2 the page sets text after a counter() 1/128 px further right than snapDOM\'s SVG image does, so one letter lands on another sub-pixel; two adjacent text nodes differ the same way, and one text node matches' },
    'cms-visible': { pixels: { 1: 2090, 2: 10236 }, reason: 'snapDOM inlines getComputedStyle values rounded to 6 significant digits; it differs on the same pixels as fault-precision' },
    'first-line-letter': { pixels: { 1: 1340, 2: 3747 }, reason: 'snapDOM draws the copied paragraph\'s first line in the paragraph\'s color; it draws the same paragraph on a plain page in its ::first-line color' },
  },
}
// Headless Chrome draws at 60 Hz, and a slice adds at most SLICE_MS (4 ms)
// to a frame, so a sliced build holds no frame past two intervals. Measured
// 16.8 ms at most on cms-128; slices yielded through scheduler.yield() held
// frames 83–117 ms, which this catches (2026-12-12).
const LONGEST_FRAME_MS = 33.4

/** Builds one copy/ with the page in one condition, captures it, and compares it with that condition's screenshot. */
async function measure(page, name, engine, scale, run) {
  const label = `${run.target} ${run.law}${run.heldInner ? ' inner-held' : ''}`
  if (only && !only.test(`${name} ${label}`)) return
  try {
    const meta = await page.evaluate((r) => globalThis.__elementCapture.capture(r.target, r.law, r.heldInner), run)
    await settleFrames(page, 4)
    const shot = await page.screenshot({ encoding: 'base64' })
    const changed = await page.evaluate((id, s) => globalThis.__elementCapture.pageChanged(id, s), run.target, shot)
    report.pageChanges.push({ name, label, changed })
    if (changed > 0) failures.push(`${name} ${label}: holding the copy changed ${changed} page px in the target's box`)
    const row = await page.evaluate((id) => globalThis.__elementCapture.compare(id), run.target)
    const { evidence, ...rest } = row
    const entry = { name, engine, scale, ...run, buildMs: meta.buildMs, paints: meta.paints, copyBox: meta.box, ...rest, verdict: verdict(row) }
    if (evidence) {
      entry.evidence = `${name}-${label}`.replaceAll(/[^a-z0-9.]+/gi, '-') + '.png'
      writeFileSync(path.join(outDir, entry.evidence), Buffer.from(evidence, 'base64'))
    }
    report.rows.push(entry)
    console.log(`  ${label}: ${entry.verdict}${entry.verdict === 'differs' ? ` (${row.pixels} px, max Δ${row.maxDelta}, ${row.translucent} translucent, ${row.edge} edge max Δ${row.edgeMaxDelta}${row.boxMismatch ? `, store ${row.boxStore} from ${row.phase} vs box ${row.expectedBox}` : ''}${row.unshown ? `, ${row.unshown} page px outside the frame` : ''})` : ''}; built in ${meta.buildMs.toFixed(1)} ms`)
  } catch (error) {
    report.rows.push({ name, engine, scale, ...run, error: String(error.message ?? error) })
    failures.push(`${name} ${label}: ${error.message ?? error}`)
    console.log(`  ${label}: ${error.message ?? error}`)
  } finally {
    await page.evaluate(() => globalThis.__elementCapture.release())
  }
}

const failures = []
const report = { host: os.hostname(), chrome: '', scales: SCALES, engines: ENGINES, noFlag, rows: [], pageChanges: [], refusals: [], timing: {}, faults: [], capability: [] }

const server = await createServer({
  configFile: false,
  root: here,
  publicDir: path.join(ROOT, 'apps', 'lab', 'public'),
  logLevel: 'warn',
  resolve: { alias: { '@munari/core': path.join(ROOT, 'packages', 'core', 'src', 'index.ts') } },
  server: { port: 0, fs: { allow: [ROOT] } },
})
await server.listen()
const base = server.resolvedUrls?.local[0]
assert(base, 'Vite did not start')

// Another port is another origin, and without a CORS header script cannot read the sheet.
const otherOrigin = createHttpServer((_request, response) => response.writeHead(200, { 'content-type': 'text/css' }).end('.ec-unused { color: red }'))
otherOrigin.listen(0, '127.0.0.1')
await once(otherOrigin, 'listening')
const unreadableSheet = `http://127.0.0.1:${otherOrigin.address().port}/sheet.css`
const PASSES = ENGINES.flatMap((engine) => [{ engine, sheet: null }, { engine, sheet: unreadableSheet }])

const verdict = (row) => row.otherDensity ? 'other density' : row.clipped ? 'clipped' : row.pixels === 0 && row.translucent === 0 && !row.boxMismatch && row.unshown === 0 ? 'match' : 'differs'

try {
  for (const scale of SCALES) {
    const browser = await launchChrome({
      executablePath: requireChrome(),
      headless: true,
      defaultViewport: null,
      protocolTimeout: 600_000,
      args: [
        ...(noFlag ? [] : ['--enable-features=CanvasDrawElement']),
        `--force-device-scale-factor=${scale}`, '--window-size=1200,2400', '--hide-scrollbars',
        '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
      ],
    })
    report.chrome = await browser.version()
    let timed = false
    try {
      for (const { engine, sheet } of PASSES) {
        const name = `${engine} dpr${scale}${sheet ? ' unreadable-sheet' : ''}`
        const page = await browser.newPage()
        page.setDefaultTimeout(60_000)
        const problems = []
        page.on('pageerror', (error) => problems.push(String(error)))
        try {
          await page.goto(`${base}?${new URLSearchParams({ engine, ...(sheet && { sheet }) })}`, { waitUntil: 'load' })
          await page.waitForFunction(() => globalThis.__elementCapture !== undefined)
          const state = await page.evaluate(() => globalThis.__elementCapture.ready())
          report.capability.push({ name, ...state })
          console.log(`${name}: engine ${state.engine}, available ${state.available}, faces ${state.facesLoaded}, image ${state.imageDecoded}`)
          if (!state.available || state.engine !== engine) {
            const message = `${name}: the ${engine} engine is not available (installed: ${state.engine})`
            if (strict) failures.push(message)
            console.log(message)
            continue
          }
          if (state.sheetRead !== !sheet) failures.push(`${name}: expected script to ${sheet ? 'be refused' : 'read'} every sheet`)
          if (!state.facesLoaded || !state.imageDecoded) failures.push(`${name}: the fixture's faces or image did not load, so those targets prove nothing`)

          await settleFrames(page, 4)
          const truth = await page.evaluate((s) => globalThis.__elementCapture.storeTruth(s), await page.screenshot({ encoding: 'base64' }))
          report.offGrid = { ...report.offGrid, [scale]: truth.offGrid }

          for (const { target, code } of REFUSALS) {
            const refused = await page.evaluate((id) => globalThis.__elementCapture.refusal(id), target)
            report.refusals.push({ name, target, expected: code, ...refused })
            console.log(`  ${target}: refused ${refused.code ?? 'nothing'}`)
            if (refused.code !== code) failures.push(`${name} ${target}: expected the refusal ${code}, got ${refused.code ?? 'a copy'}`)
          }

          const refused = new Set(REFUSALS.map((r) => r.target))
          const targets = (await page.evaluate(() => globalThis.__elementCapture.targets())).filter((t) => !refused.has(t))
          const runs = targets.map((target) => ({ target, law: 'shipped', heldInner: false }))
          runs.push({ target: 'nested-outer', law: 'shipped', heldInner: true })
          if (!sheet) runs.push(...FAULTS.filter((fault) => !fault.engines || fault.engines.includes(engine)))
          for (const run of runs) await measure(page, name, engine, scale, run)


          if (!timed) {
            timed = true
            report.timing[scale] = await page.evaluate(() => globalThis.__elementCapture.timing())
            for (const t of report.timing[scale]) {
              const reads = t.reads ? `reads p50: getComputedStyle ${t.reads.resolved.p50.toFixed(2)} ms, Typed OM ${t.reads.typed.p50.toFixed(2)} ms` : ''
              if (!t.build) { console.log(`  ${t.id} (${t.elements} el): ${t.refused ?? 'over the limit'}; ${reads}`); continue }
              if (t.longestFrame.max > LONGEST_FRAME_MS) failures.push(`${name} build ${t.id}: held a frame for ${t.longestFrame.max.toFixed(1)} ms`)
              console.log(`  build ${t.id} (${t.elements} el): p50 ${t.build.p50.toFixed(2)} p95 ${t.build.p95.toFixed(2)} max ${t.build.max.toFixed(2)} ms; longest frame p50 ${t.longestFrame.p50.toFixed(1)} max ${t.longestFrame.max.toFixed(1)} ms; ${reads}`)
            }
          }
          if (problems.length) console.log(`  page errors: ${problems.join(' | ')}`)
        } finally {
          await page.close()
        }
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  otherOrigin.close()
  await server.close()
}

// A fault is detected when it differs wherever the shipped law matched.
for (const fault of FAULTS) {
  for (const row of report.rows.filter((r) => r.target === fault.target && r.law === fault.law && !r.error)) {
    const baseRow = report.rows.find((r) => r.name === row.name && r.target === fault.target && r.law === 'shipped' && r.heldInner === fault.heldInner)
    if (baseRow?.verdict !== 'match') continue
    const detected = row.verdict === 'differs'
    report.faults.push({ name: row.name, ...fault, detected })
    if (!detected) failures.push(`${row.name}: the deliberate fault ${fault.law} on ${fault.target} matched the page`)
  }
}
for (const row of report.rows.filter((r) => r.law === 'shipped' && !r.error)) {
  const engineLimit = ENGINE_LIMITS[row.engine]?.[row.target]
  const recorded = engineLimit?.pixels[row.scale]
  const where = `${row.name} ${row.target}${row.heldInner ? ' inner-held' : ''}`
  if (engineLimit && recorded !== undefined && !row.heldInner) {
    report.engineLimits = [...(report.engineLimits ?? []), { name: row.name, target: row.target, pixels: row.pixels, recorded, limit: engineLimit.reason }]
    if (row.verdict === 'match') failures.push(`${where}: matches now; remove it from ENGINE_LIMITS`)
    else if (row.pixels !== recorded) failures.push(`${where}: differs on ${row.pixels} px where ENGINE_LIMITS records ${recorded} px; ${row.pixels > recorded ? 'find what grew' : 'record the new count'}`)
    else console.log(`  engine limit ${where}: ${row.pixels} px as recorded; ${engineLimit.reason}`)
  } else if (row.verdict === 'differs') failures.push(`${where}: the shipped copy differs from the page on ${row.pixels} px${row.unshown ? ` and leaves ${row.unshown} page px outside its frame` : ''}`)
}
const clipped = report.rows.filter((r) => r.verdict === 'clipped')
if (clipped.length) failures.push(`${clipped.length} rows cut off by the screenshot, starting with ${clipped[0].name} ${clipped[0].target}`)
const judged = report.faults.length
writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2))
console.log(`[element-capture] ${judged} fault checks where the base law matched; report and evidence in ${outDir}`)
if (judged === 0) failures.push('No deliberate fault ran against a base law that matched the page, so the comparison is unproven')
if (failures.length) {
  console.error('element-capture FAILED:')
  for (const failure of failures) console.error(`  ${failure}`)
  process.exit(1)
}

async function settleFrames(page, frames) {
  await page.evaluate((n) => new Promise((resolve) => {
    let left = n
    const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick))
    requestAnimationFrame(tick)
  }), frames)
}
