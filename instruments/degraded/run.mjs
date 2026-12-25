// Native fallback gestures in Flight, Genie, Knobs, Selection, Logo and Gravity.
//
// A Surface without capture capability keeps its DOM and reports the reason,
// so nothing throws from the outside. What breaks is a gesture that arms a
// transition only a renderer can finish: knobs carry/resize, genie minimize,
// or flight drag (2026-08-23). Each scene must complete its native gestures
// and finish with an empty error console.
//
// DEGRADED_RENDERER=1 leaves DOM capture on and refuses WebGPU adapters and
// WebGL 2 contexts instead. Tear Planner, Flight, Genie and Knobs must
// still finish their native gestures. CI runs both.
//
// DEGRADED_FAULT=<name> serves the named fault from sourcePatches.mjs, runs
// only the check it breaks, and passes when that check fails with the failure
// the fault declares. A fault whose check refuses the renderer needs
// DEGRADED_RENDERER=1, and the others need it unset.

import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { checkDegradedFlight } from './degradedFlight.mjs'
import { checkDegradedScenes } from './degradedScenes.mjs'
import { BROWSER_REFUSAL_SCENES, checkBrowserRefusalNotice, checkRendererFallback } from './rendererFallback.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const chromePath = findChrome()
const strict = process.env.STRICT_CAPABILITY === '1'
const rendererUnavailable = process.env.DEGRADED_RENDERER === '1'
const fault = process.env.DEGRADED_FAULT || null
if (fault && !faults[fault]) throw new Error(`DEGRADED_FAULT=${fault} names no fault; known: ${Object.keys(faults).join(', ')}`)
if (fault && faults[fault].renderer !== rendererUnavailable) throw new Error(`DEGRADED_FAULT=${fault} needs DEGRADED_RENDERER ${faults[fault].renderer ? '=1' : 'unset'}`)
const rendererStartRefusal = 'RendererStartError: [munari] SurfaceCanvas could not start WebGPU or its WebGL 2 fallback'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function skip(reason) {
  const message = `degraded gate SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : message)
  process.exit(strict ? 1 : 0)
}

if (!chromePath) skip('no Chrome executable found (set CHROME_PATH)')

let browser
let server
const deadline = armHardDeadline(import.meta.url, () => browser?.process()?.kill('SIGKILL'))

const problems = []
const note = (message) => problems.push(message)

try {
  // Chrome 157+ enables CanvasDrawElement by default, so set it explicitly.
  browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      rendererUnavailable ? '--enable-features=CanvasDrawElement' : '--disable-features=CanvasDrawElement',
      '--enable-unsafe-swiftshader',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  })
  server = await createServer({
    root: labRoot,
    logLevel: 'silent',
    server: { port: 0 },
    plugins: [sourcePatchPlugin('degraded', sourcePatches, () => ({ fault }))],
  })
  await server.listen()
  const port = server.httpServer.address().port

  let page
  let errors = []
  const go = async (scene, ready, delayRenderer = false, refuseRenderer = rendererUnavailable, { chrome = false } = {}) => {
    await page?.close()
    errors = []
    page = await browser.newPage()
    await page.setViewport({ width: 1200, height: 820, deviceScaleFactor: 1 })
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }])
    const expectRendererRefusal = rendererUnavailable && (scene === 'genie' || scene === 'knobs')
    let reportedRefusal = false
    const recordError = (text) => {
      const isStartupReport = text.split('\n', 1)[0] === rendererStartRefusal
      const isBoundaryReport =
        text.startsWith(`%o\n\n%s\n\n%s\n ${rendererStartRefusal} The above error occurred in the <CanvasImpl> component.`) &&
        text.endsWith('using the error boundary you provided, RendererStartBoundary.')
      if (expectRendererRefusal && (isStartupReport || isBoundaryReport)) {
        if (!reportedRefusal) console.log(`${scene}: observed the induced renderer startup refusal`)
        reportedRefusal = true
      } else errors.push(text)
    }
    page.on('pageerror', (error) => recordError(String(error)))
    page.on('response', response => { if (response.status() >= 400 && new URL(response.url()).pathname !== '/favicon.ico') errors.push(`HTTP ${response.status()} ${response.url()}`) })
    page.on('requestfailed', request => { if (new URL(request.url()).pathname !== '/favicon.ico') errors.push(`${request.failure()?.errorText} ${request.url()}`) })
    page.on('console', (message) => {
      const text = message.text()
      if (message.type() !== 'error') return
      if (text.startsWith('Failed to load resource')) return
      recordError(text)
    })
    if (refuseRenderer) {
      await page.evaluateOnNewDocument(delayed => {
        const gpu = navigator.gpu
        if (delayed && gpu) {
          const requestAdapter = gpu.requestAdapter.bind(gpu)
          const held = new Promise(resolve => { window.releaseTestAdapter = resolve })
          gpu.requestAdapter = async (...options) => {
            window.testAdapterRequested = true
            await held
            return requestAdapter(...options)
          }
          return
        }
        if (navigator.gpu) navigator.gpu.requestAdapter = async () => null
        const getContext = HTMLCanvasElement.prototype.getContext
        HTMLCanvasElement.prototype.getContext = function (type, ...options) {
          if (type === 'webgl2') return null
          return getContext.call(this, type, ...options)
        }
      }, delayRenderer)
    }
    await page.goto(`http://localhost:${port}/?scene=${scene}&${chrome ? 'framed' : 'bare'}&capture=none`, { waitUntil: 'load' })
    await page.waitForSelector(ready, { timeout: 20_000 })
    await sleep(500)
    if (rendererUnavailable) {
      await page.waitForFunction(() => window.__munari?.engine() === 'html-in-canvas')
    } else {
      const capability = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
      if (capability) note(`${scene}: the served page enabled capture, so this is not a native fallback run`)
    }
  }
  const settle = async (scene) => {
    if (errors.length) note(`${scene}: console/page errors — ${errors.join(' | ')}`)
  }
  const centre = (selector, nth = 0) =>
    page.evaluate(
      ({ selector, nth }) => {
        const el = document.querySelectorAll(selector)[nth]
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
      },
      { selector, nth },
    )
  const dragSteps = async (from, to, steps, onStep) => {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    for (let i = 1; i <= steps; i++) {
      const x = from.x + ((to.x - from.x) * i) / steps
      const y = from.y + ((to.y - from.y) * i) / steps
      await page.mouse.move(x, y)
      await sleep(40)
      if (onStep) await onStep(i, Math.round(x), Math.round(y))
    }
    await page.mouse.up()
    await sleep(450)
  }

  {
    const probe = await browser.newPage()
    const capable = await probe.evaluate(
      () => 'drawElementImage' in document.createElement('canvas').getContext('2d'),
    )
    await probe.close()
    if (capable !== rendererUnavailable) {
      await browser.close()
      browser = null
      await server.close()
      server = null
      const reason = rendererUnavailable
        ? 'does not support CanvasDrawElement for the renderer fallback test'
        : 'kept CanvasDrawElement enabled despite --disable-features=CanvasDrawElement'
      skip(`Chrome at ${chromePath} ${reason}`)
    }
  }

  const context = { go, currentPage: () => page, centre, dragSteps, settle, sleep, note }
  if (fault && !rendererUnavailable) {
    await checkDegradedFlight(context)
    const caught = problems.filter((problem) => faults[fault].fails.test(problem))
    const unexpected = problems.filter((problem) => !caught.includes(problem))
    if (!caught.length || unexpected.length) {
      console.error(`degraded gate FAILED: the ${fault} fault must fail Flight with its declared failure and nothing else; caught: ${caught.length}; other problems: ${unexpected.join(' | ') || 'none'}`)
      process.exit(1)
    }
    console.log(JSON.stringify({ gate: 'degraded', fault, caught }, null, 2))
    problems.length = 0
  } else if (fault) {
    await checkBrowserRefusalNotice(context)
    const caught = problems.filter((problem) => faults[fault].fails.test(problem))
    const uncaughtScenes = BROWSER_REFUSAL_SCENES.map(([scene]) => scene).filter((scene) => !caught.some((problem) => problem.startsWith(`${scene}: `)))
    const unexpected = problems.filter((problem) => !caught.includes(problem))
    if (uncaughtScenes.length || unexpected.length) {
      console.error(`degraded gate FAILED: the ${fault} fault must fail every scene with its declared failure and nothing else; not caught in: ${uncaughtScenes.join(', ') || 'none'}; other problems: ${unexpected.join(' | ') || 'none'}`)
      process.exit(1)
    }
    console.log(JSON.stringify({ gate: 'degraded', fault, caught }, null, 2))
    problems.length = 0
  } else if (rendererUnavailable) {
    await checkRendererFallback(context)
    await checkBrowserRefusalNotice(context)
  } else {
    await checkDegradedFlight(context)
    await checkDegradedScenes(context)
  }

  if (problems.length) {
    console.error(`degraded gate FAILED (${problems.length}):`)
    for (const problem of problems) console.error(`  - ${problem}`)
    process.exit(1)
  }
  console.log(fault
    ? `degraded gate PASSED — the ${fault} fault failed its check`
    : rendererUnavailable
    ? 'degraded gate PASSED — native actions with capture available and renderer unavailable'
    : 'degraded gate PASSED — native fallback gestures in six scenes')
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}
