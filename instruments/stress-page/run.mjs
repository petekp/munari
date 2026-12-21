// Stress page gate — loads the lab's stress page headless, runs every section
// at a fixed pressure on each capture engine, and fails when any section does.
//
// The page decides each section's verdict from what the library reports
// (apps/lab/src/scenes/stress/stressHarness.ts); this gate does not judge
// pixels or timing itself. It supplies what the page cannot make on its own:
// a document per capture engine (the engine is one per document,
// decisions.md #60), trusted pointer input through `__stressTrustedInput`,
// and a deadline.
//
// Env: STRESS_PRESSURE (1–8, default 2) sets each section's pressure;
// STRESS_ENGINES (default `native,snapdom`) names the documents to load;
// STRESS_ONLY (comma-separated section ids) narrows the run; STRESS_FAULT
// serves the lab with one behavior broken (sourcePatches.mjs).
// STRICT_CAPABILITY=1 fails when Chrome lacks html-in-canvas instead of
// skipping the native document. STRESS_DETAILS=1 prints every check's
// detail, passing ones too.
//
// Each case is `<engine>:<section>`, so a fault report says which section on
// which engine caught it, and that no other section failed beside it.
//
// A check the page cannot judge on its adapter prints UNVERIFIED with its
// reason and fails nothing; it is never counted as a pass. The glass
// section's pixel checks are unverified on a fallback (software) adapter,
// such as SwiftShader on a hosted runner, and run in full on a hardware GPU
// (decisions.md #112).

import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { openGatePage } from '../gpuGatePage.mjs'
import { writeFaultReport } from '../faultReport.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const labRoot = path.resolve(here, '..', '..', 'apps', 'lab')
const strict = process.env.STRICT_CAPABILITY === '1'
const pressure = Number(process.env.STRESS_PRESSURE ?? '2')
const engines = (process.env.STRESS_ENGINES ?? 'native,snapdom').split(',').filter(Boolean)
const only = process.env.STRESS_ONLY ?? ''
const printsEveryDetail = process.env.STRESS_DETAILS === '1'
const fault = process.env.STRESS_FAULT || null
// The page's own limits bound each section (stressSections.ts); this bounds
// the whole gate, launch and both documents included, so a hung page still
// writes its report.
const DEADLINE_S = 600
// The viewport every run uses: the stage column is 660 px wide beside the
// results table, and device scale 1 keeps the capture cost of 32 cards at
// pressure 8 inside a hosted runner's budget.
const VIEWPORT = { width: 1400, height: 900, deviceScaleFactor: 1 }

function exitSkip(reason) {
  const message = `stress-page gate SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : message)
  writeFaultReport(fault, [])
  process.exit(strict ? 1 : 0)
}

if (fault && !Object.hasOwn(faults, fault)) {
  console.error(`stress-page gate: STRESS_FAULT must be one of ${Object.keys(faults).join(', ')}`)
  process.exit(1)
}
if (!Number.isInteger(pressure) || pressure < 1 || pressure > 8) {
  console.error('stress-page gate: STRESS_PRESSURE must be a whole number from 1 to 8')
  process.exit(1)
}
for (const engine of engines) {
  if (engine !== 'native' && engine !== 'snapdom') {
    console.error(`stress-page gate: STRESS_ENGINES names ${engine}; use native and snapdom`)
    process.exit(1)
  }
}

const chromePath = findChrome()
if (!chromePath) exitSkip('no Chrome executable found (set CHROME_PATH)')

const cases = []
const unverified = []
let browser
let server
const deadline = setTimeout(() => {
  console.error(`stress-page gate: hard ${DEADLINE_S} s deadline hit`)
  writeFaultReport(fault, [...cases, { label: 'deadline', failure: `the gate was still running at its hard ${DEADLINE_S} s deadline` }])
  process.exit(1)
}, DEADLINE_S * 1000)

/** Formats one section result as the gate's case. */
function caseOf(engine, result) {
  if (result.verdict !== 'fail') return { label: `${engine}:${result.id}`, failure: null }
  const failed = result.checks.filter((check) => check.outcome === 'fail').map((check) => `${check.name}: ${check.detail}`)
  return { label: `${engine}:${result.id}`, failure: failed.join('; ') }
}

try {
  browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      ...(process.env.STRESS_SWIFTSHADER ? ['--use-webgpu-adapter=swiftshader'] : []),
    ],
  })
  const probe = await browser.newPage()
  const capable = await probe.evaluate(() => 'drawElementImage' in document.createElement('canvas').getContext('2d'))
  await probe.close()

  const served = sourcePatchPlugin('stress-fault', sourcePatches, () => ({ fault }))
  server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 }, plugins: [served] })
  await server.listen()
  const port = server.httpServer.address().port

  for (const engine of engines) {
    if (engine === 'native' && !capable) {
      const reason = `Chrome at ${chromePath} has no drawElementImage, so the native document cannot run`
      if (strict) throw new Error(`STRICT_CAPABILITY=1: ${reason}`)
      console.warn(`stress-page gate: skipping native: ${reason}`)
      continue
    }
    const query = new URLSearchParams({ scene: 'stress', bare: '', pressure: String(pressure) })
    if (engine === 'snapdom') query.set('capture', 'snapdom')
    if (only) query.set('only', only)
    if (process.env.STRESS_BUILD_DELAY) query.set('buildDelay', process.env.STRESS_BUILD_DELAY)
    if (process.env.STRESS_QUEUE_DELAY) query.set('queueDelay', process.env.STRESS_QUEUE_DELAY)
    if (process.env.STRESS_PIPELINE_DELAY) query.set('pipelineDelay', process.env.STRESS_PIPELINE_DELAY)
    const url = `http://localhost:${port}/?${query}`.replace('bare=', 'bare')
    const started = performance.now()
    const { page, errors } = await openGatePage(browser, url, { ...VIEWPORT, nativeCapture: engine === 'native' })
    await page.exposeFunction('__stressTrustedInput', async (kind, x, y) => {
      if (kind === 'click') await page.mouse.click(x, y)
      else await page.mouse.move(x, y)
    })
    await page.waitForFunction(() => Boolean(window.__stress), { timeout: 30_000 })
    if (process.env.STRESS_CPU_THROTTLE) { const cdp = await page.createCDPSession(); await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.STRESS_CPU_THROTTLE) }) }
    const pageEngine = await page.evaluate(() => window.__stress.engine)
    const expected = engine === 'native' ? 'html-in-canvas' : 'snapdom'
    if (pageEngine !== expected) throw new Error(`the ${engine} document captures with ${pageEngine}, not ${expected}`)
    const results = await page.evaluate((level) => window.__stress.runAll(level), pressure)
    console.log(`stress-page ${engine} (pressure ${pressure}) took ${((performance.now() - started) / 1000).toFixed(1)} s`)
    for (const result of results) {
      const record = caseOf(engine, result)
      cases.push(record)
      const frames = result.frames.frames > 0 ? `, longest frame gap ${Math.round(result.frames.longestGapMs)} ms (p95 ${Math.round(result.frames.p95GapMs)})` : ''
      console.log(`  ${result.verdict.padEnd(10)} ${result.id} in ${Math.round(result.durationMs)} ms${frames}${result.skipped ? ` — ${result.skipped}` : ''}`)
      for (const check of result.checks) {
        if (check.outcome === 'fail') console.log(`       FAIL ${check.name}: ${check.detail}`)
        else if (check.outcome === 'unverified') {
          unverified.push(`${engine}:${result.id} ${check.name}`)
          console.log(`       UNVERIFIED ${check.name}: ${check.detail}`)
        } else if (printsEveryDetail) console.log(`       pass ${check.name}: ${check.detail}`)
      }
    }
    const pageErrors = errors.filter((message) => message.startsWith('pageerror:'))
    cases.push({ label: `${engine}:page errors`, failure: pageErrors.length ? pageErrors.slice(0, 3).join(' | ') : null })
    for (const message of errors) console.log(`  page said ${message}`)
    await page.close()
  }
} catch (error) {
  console.error(`stress-page gate: ${error instanceof Error ? error.stack : String(error)}`)
  cases.push({ label: 'setup', failure: error instanceof Error ? error.message : String(error) })
} finally {
  await browser?.close()
  await server?.close()
  clearTimeout(deadline)
}

writeFaultReport(fault, cases)
const failed = cases.filter((entry) => entry.failure !== null)
if (cases.length === 0) {
  console.error('stress-page gate: no section ran')
  process.exit(1)
}
if (failed.length > 0) {
  console.error(`stress-page gate FAILED: ${failed.map((entry) => entry.label).join(', ')}`)
  process.exit(1)
}
const unverifiedNote = unverified.length > 0 ? `; UNVERIFIED on this adapter: ${unverified.join(', ')}` : ''
console.log(`stress-page gate passed: ${cases.length} cases${unverifiedNote}`)
