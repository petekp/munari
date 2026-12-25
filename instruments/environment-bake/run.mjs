// Environment bake — runs main.tsx's modes in headless Chrome, one page
// load each, and judges each record with environmentBakeVerdicts.mjs:
// bakeEnvironment against three's own atlas on both backends, a live
// useBakedEnvironment's rate, rest and failures, where its bake falls in a
// frame, which environment each presented frame shows as hooks come and
// go, whether a source change builds a pipeline inside a frame, and
// whether a cube render target bakes as the same cube texture does.
//
// Without WebGPU the page proves nothing: it fails under
// STRICT_CAPABILITY=1 and otherwise prints SKIP. ENV_BAKE_MODES=<list>
// runs some modes; a mode's variant follows a colon. ENV_BAKE_FAULT=<name>
// serves a deliberate fault from sourcePatches.mjs (faults.mjs lists them),
// and FAULT_REPORT=<path> writes each mode's failures for faultRun.mjs.
//
// Limits: color is judged on the sphere's pixels, not in every atlas direction,
// and a blocking build is seen only through createRenderPipeline. On SwiftShader,
// CI included, the live-rate, live-rest, live-throw and released modes do not run.

import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { writeFaultReport } from '../faultReport.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { judge } from './environmentBakeVerdicts.mjs'
import { servedFault } from './faults.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const strict = process.env.STRICT_CAPABILITY === '1'
const fault = servedFault()
const ALL_MODES = [
  'atlas', 'atlas:webgl',
  'live-rate:20', 'live-rate:45', 'live-rest', 'live-throw', 'live-gpu', 'live-gpu:webgl',
  'frame-order:contact', 'frame-order:post',
  'swap', 'drawn-first', 'siblings', 'siblings:fail', 'siblings:late',
  'strict', 'plain', 'released', 'reveal', 'after-load',
  'pipelines:scene', 'pipelines:texture', 'pipelines:static', 'variants', 'variants:webgl',
]
const modes = process.env.ENV_BAKE_MODES ? process.env.ENV_BAKE_MODES.split(',') : ALL_MODES
// The live-gpu modes run about 14.5 of three's bakes end to end: 49 s at a
// 3.4 s bake and 70 s at a 4.8 s bake on CI's SwiftShader (runs 50636440719,
// 50611832445, 2026-12-20), and CI's bake time varied 1.4 times between those
// runs. 180 s holds a bake up to about 12 s.
const MODE_TIMEOUT_MS = 180_000
// WEBGPU_CHROME_ARGS forces SwiftShader on Linux, which draws on the CPU.
// These cases need hardware timing, and on CI's pinned Chrome in an amd64
// container their setup did not hold (m2, 2026-12-18): the canvas drew
// 9-15 frames a second and each build finished before the unmount.
const softwareRendering = WEBGPU_CHROME_ARGS.includes('--use-vulkan=swiftshader')
const NEEDS_HARDWARE_TIMING = {
  'live-rate:20': 'it judges a bake rate only at 20 frames a second or more',
  'live-rate:45': 'it judges a bake rate only at 20 frames a second or more',
  'live-rest': 'it expects 15 or more bakes in a second of changes, one per frame at 20 a second',
  'live-throw': 'it allows 250 ms after the error, which a slow frame outlasts',
  released: 'it needs a build still running at the unmount',
}
const skippedOnSoftware = []

const chromePath = findChrome()
if (!chromePath) {
  console.error('environment-bake: no Chrome executable found (set CHROME_PATH)')
  process.exit(1)
}

let running = 'startup'
const deadline = armHardDeadline(import.meta.url, () => console.error(`environment-bake: it was running ${running}`))

let server
let browser
const failures = []
// Each mode run, with its failures joined, or null when it passed.
const cases = []
const pipelineCounts = {}
let skipped = false
try {
  server = await createServer({
    configFile: false,
    root: here,
    logLevel: 'warn',
    plugins: [sourcePatchPlugin('environment-bake', sourcePatches, () => ({ fault }))],
    resolve: {
      alias: {
        '@munari/core': path.join(repoRoot, 'packages', 'core', 'src', 'index.ts'),
        '@petepetrash/munari/advanced': path.join(repoRoot, 'packages', 'react', 'src', 'advanced.ts'),
        '@petepetrash/munari': path.join(repoRoot, 'packages', 'react', 'src', 'index.ts'),
      },
    },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot, here] } },
  })
  await server.listen()
  const url = server.resolvedUrls.local[0]
  browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [...WEBGPU_CHROME_ARGS, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
  })

  for (const mode of modes) {
    running = mode
    const [name, variant = ''] = mode.split(':')
    const log = (line) => console.log(`environment-bake [${mode}]: ${line}`)
    if (softwareRendering && mode in NEEDS_HARDWARE_TIMING) {
      log(`not run on SwiftShader: ${NEEDS_HARDWARE_TIMING[mode]}`)
      skippedOnSoftware.push(mode)
      continue
    }
    const page = await browser.newPage()
    const problems = []
    page.on('pageerror', (error) => problems.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) problems.push(message.text())
    })
    await page.setViewport({ width: 400, height: 200, deviceScaleFactor: 1 })
    const query = new URLSearchParams({ mode: name, variant, nonce: String(1 + Math.floor(Math.random() * 999_999)) })
    try {
      // On SwiftShader atlas:webgl's page took 32 s to load, so a load gets a mode's budget.
      await page.goto(`${url}?${query}`, { waitUntil: 'load', timeout: MODE_TIMEOUT_MS })
      await page.waitForFunction(() => window.__environmentBake?.done === true, { timeout: MODE_TIMEOUT_MS })
    } catch (error) {
      const partial = await page.evaluate(() => window.__environmentBake ? { events: window.__environmentBake.events.length, errors: window.__environmentBake.errors } : null).catch(() => null)
      const failure = `no result (${error.message}); recorded ${JSON.stringify(partial)}; page problems: ${problems.join(' | ') || 'none'}`
      failures.push(`${mode}: ${failure}`)
      cases.push({ label: mode, failure })
      await page.close()
      continue
    }
    const record = await page.evaluate(() => window.__environmentBake)
    const built = await page.evaluate(() => window.__envPipelines)
    await page.close()
    const expected = variant === 'webgl' ? 'webgl2' : 'webgpu'
    if (record.backend !== expected) {
      const failure = `backend ${record.backend}, expected ${expected}${strict ? ' (STRICT_CAPABILITY=1)' : ''}`
      if (strict || expected === 'webgl2') {
        failures.push(`${mode}: ${failure}`)
        cases.push({ label: mode, failure })
      } else skipped = true
      log(`backend ${record.backend}, nothing measured`)
      continue
    }
    pipelineCounts[mode] = built.length
    const found = judge(mode, record, built, log)
    if (problems.length > 0) found.push(`page problems: ${problems.join(' | ')}`)
    failures.push(...found.map((failure) => `${mode}: ${failure}`))
    cases.push({ label: mode, failure: found.length ? found.join('; ') : null })
    log(found.length ? `${found.length} failure(s)` : 'pass')
  }
  // StrictMode's discarded mount must build nothing a plain mount does not.
  if ('strict' in pipelineCounts && 'plain' in pipelineCounts) {
    console.log(`environment-bake: pipelines built, StrictMode ${pipelineCounts.strict}, plain ${pipelineCounts.plain}`)
    if (pipelineCounts.strict > pipelineCounts.plain) failures.push(`strict: ${pipelineCounts.strict} pipelines built against ${pipelineCounts.plain} without StrictMode`)
  }
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}

writeFaultReport(fault, cases)
if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
if (skippedOnSoftware.length > 0) console.log(`environment-bake: not run on SwiftShader, left to a hardware GPU: ${skippedOnSoftware.join(', ')}`)
console.log(skipped ? 'SKIP: WebGPU unavailable' : 'PASS')
