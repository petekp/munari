// probe:element-capture — can a kept copy of a page element match the page?
//
// Drives main.ts once per engine and device scale: takes the page's own
// pixels under each page condition, then, with the page in each condition,
// builds and captures every hostile target's copy by every copy law and
// compares the capture canvas with the page. On the plain page it also checks
// that the page did not change while the copy was held. Deliberate faults run beside the laws and
// must fail, or the run fails. Copy build time is measured once per scale.
//
// A probe, not a gate: which targets a law matches is the measurement, so a
// target that differs is reported, not failed. The run fails when a fault
// goes undetected, when the screenshot cuts off a target, when the native
// engine is missing under STRICT_CAPABILITY=1, or when the fixture's faces
// or image did not load.
//
// ELEMENT_CAPTURE_SCALES=1,2  ELEMENT_CAPTURE_ENGINES=html-in-canvas,snapdom
// ELEMENT_CAPTURE_NO_FLAG=1 launches Chrome without CanvasDrawElement, to see
// the native path a visitor without the flag gets. ELEMENT_CAPTURE_OUT names
// the directory for report.json and the evidence PNGs (page, capture,
// differing pixels, side by side).
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { requireChrome } from '../findChrome.mjs'

const here = import.meta.dirname
const ROOT = path.resolve(here, '../..')
const strict = process.env.STRICT_CAPABILITY === '1'
const noFlag = process.env.ELEMENT_CAPTURE_NO_FLAG === '1'
const SCALES = (process.env.ELEMENT_CAPTURE_SCALES ?? '1,2').split(',').map(Number)
const ENGINES = (process.env.ELEMENT_CAPTURE_ENGINES ?? 'html-in-canvas,snapdom').split(',')
const only = process.env.ELEMENT_CAPTURE_ONLY ? new RegExp(process.env.ELEMENT_CAPTURE_ONLY) : null
const outDir = process.env.ELEMENT_CAPTURE_OUT || path.join(os.tmpdir(), `element-capture-${Date.now()}`)
mkdirSync(outDir, { recursive: true })

const CONDITIONS = ['plain', 'layer', 'grid']
const LAWS = ['copy', 'copy-integer', 'copy-phased', 'clone']
// A nested target's inner element is held, as /gpu's slot path holds content
// it draws elsewhere; the outer copy must still show it.
const NESTED = [
  { law: 'copy', heldInner: true, strip: false },
  { law: 'copy', heldInner: true, strip: true },
  { law: 'clone', heldInner: true, strip: false },
  { law: 'clone', heldInner: true, strip: true },
]
// Each must differ from the page wherever its unfaulted law matched it.
const FAULTS = [
  { target: 'webfonts', law: 'fault-drop-letter-spacing', base: 'copy' },
  { target: 'candidate-code', law: 'fault-shift-1px', base: 'copy' },
  { target: 'width-213.5', law: 'copy-integer', base: 'copy' },
]

/** Builds one copy with the page in one condition, captures it, and compares it with that condition's screenshot. */
async function measure(page, name, engine, scale, condition, run) {
  const label = `${run.target} ${run.law}${run.heldInner ? ' inner-held' : ''}${run.strip ? '+strip' : ''}`
  if (only && !only.test(`${name} ${label}`)) return
  try {
    const meta = await page.evaluate((r) => globalThis.__elementCapture.capture(r.target, r.law, r.strip, r.heldInner), run)
    if (condition === 'plain') {
      await settleFrames(page, 4)
      const shot = await page.screenshot({ encoding: 'base64' })
      const changed = await page.evaluate((id, s) => globalThis.__elementCapture.pageChanged(id, s), run.target, shot)
      report.pageChanges.push({ name, label, docked: meta.docked, changed })
      if (changed > 0) console.log(`  ${label}: holding the copy changed ${changed} page px in the target's box`)
    }
    const row = await page.evaluate((id, c) => globalThis.__elementCapture.compare(id, c), run.target, condition)
    const { evidence, ...rest } = row
    const entry = { name, engine, scale, ...run, condition, buildMs: meta.buildMs, paints: meta.paints, drift: meta.drift, driftAt: meta.worst, ...rest, verdict: verdict(row) }
    if (evidence) {
      entry.evidence = `${name}-${label}-${condition}`.replaceAll(/[^a-z0-9.]+/gi, '-') + '.png'
      writeFileSync(path.join(outDir, entry.evidence), Buffer.from(evidence, 'base64'))
    }
    report.rows.push(entry)
    console.log(`  ${label} [${condition}]: ${entry.verdict}${entry.verdict === 'differs' ? ` (${row.pixels} px, max Δ${row.maxDelta}, ${row.translucent} translucent${row.boxMismatch ? `, box ${row.boxStore} vs ${row.expectedBox}` : ''})` : ''}; layout drift ${Number(meta.drift).toFixed(3)} px at ${meta.worst}`)
  } catch (error) {
    report.rows.push({ name, engine, scale, ...run, error: String(error.message ?? error) })
    console.log(`  ${label}: ${error.message ?? error}`)
  } finally {
    await page.evaluate(() => globalThis.__elementCapture.release())
  }
}

const failures = []
const report = { host: os.hostname(), chrome: '', scales: SCALES, engines: ENGINES, noFlag, rows: [], pageChanges: [], timing: {}, faults: [], capability: [] }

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

const verdict = (row) => row.otherDensity ? 'other density' : row.clipped ? 'clipped' : row.pixels === 0 && row.translucent === 0 && !row.boxMismatch ? 'match' : 'differs'

try {
  for (const scale of SCALES) {
    const browser = await puppeteer.launch({
      executablePath: requireChrome(),
      headless: true,
      defaultViewport: null,
      protocolTimeout: 600_000,
      args: [
        ...(noFlag ? [] : ['--enable-features=CanvasDrawElement']),
        `--force-device-scale-factor=${scale}`, '--window-size=1200,2000', '--hide-scrollbars',
        '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
        ...(process.env.CI ? ['--no-sandbox'] : []),
      ],
    })
    report.chrome = await browser.version()
    let timed = false
    try {
      for (const engine of ENGINES) {
        const name = `${engine} dpr${scale}`
        const page = await browser.newPage()
        page.setDefaultTimeout(60_000)
        const problems = []
        page.on('pageerror', (error) => problems.push(String(error)))
        try {
          await page.goto(`${base}?engine=${engine}`, { waitUntil: 'load' })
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
          if (!state.facesLoaded || !state.imageDecoded) failures.push(`${name}: the fixture's faces or image did not load, so those targets prove nothing`)

          for (const condition of CONDITIONS) {
            await page.evaluate((c) => globalThis.__elementCapture.setPageCondition(c), condition)
            await settleFrames(page, 4)
            const shot = await page.screenshot({ encoding: 'base64' })
            const truth = await page.evaluate((c, s) => globalThis.__elementCapture.storeTruth(c, s), condition, shot)
            if (condition === 'plain') report.offGrid = { ...report.offGrid, [scale]: truth.offGrid }
          }

          const targets = await page.evaluate(() => globalThis.__elementCapture.targets())
          const runs = []
          for (const target of targets) {
            for (const law of LAWS) runs.push({ target, law, heldInner: false, strip: false })
            if (target === 'nested-outer') for (const variant of NESTED) runs.push({ target, ...variant })
          }
          for (const fault of FAULTS) if (!fault.law.startsWith('copy')) runs.push({ target: fault.target, law: fault.law, heldInner: false, strip: false })

          // Each copy is built with the page in the condition it is compared under,
          // since the copy inlines what the page computes at that moment.
          for (const condition of CONDITIONS) {
            await page.evaluate((c) => globalThis.__elementCapture.setPageCondition(c), condition)
            await settleFrames(page, 4)
            for (const run of runs) await measure(page, name, engine, scale, condition, run)
          }
          await page.evaluate(() => globalThis.__elementCapture.setPageCondition('plain'))


          if (!timed) {
            timed = true
            report.timing[scale] = await page.evaluate(() => globalThis.__elementCapture.timing())
            for (const t of report.timing[scale]) {
              console.log(`  build ${t.id} (${t.elements} el): copy p50 ${t.copy.p50.toFixed(2)} p95 ${t.copy.p95.toFixed(2)} max ${t.copy.max.toFixed(2)} ms; computed reads p50 ${t.read.p50.toFixed(2)} ms; clone p50 ${t.clone.p50.toFixed(2)} p95 ${t.clone.p95.toFixed(2)} max ${t.clone.max.toFixed(2)} ms`)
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
  await server.close()
}

// A fault is detected when it differs under every condition where its base law matched.
for (const fault of FAULTS) {
  for (const row of report.rows.filter((r) => r.target === fault.target && r.law === fault.law && !r.heldInner && !r.error)) {
    const baseRow = report.rows.find((r) => r.name === row.name && r.target === fault.target && r.law === fault.base && !r.heldInner && r.condition === row.condition)
    if (baseRow?.verdict !== 'match') continue
    const detected = row.verdict === 'differs'
    report.faults.push({ name: row.name, condition: row.condition, ...fault, detected })
    if (!detected) failures.push(`${row.name} [${row.condition}]: the deliberate fault ${fault.law} on ${fault.target} matched the page`)
  }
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
