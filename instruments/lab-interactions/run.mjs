// Lab interaction acceptance — real pointer, focus, and handoff proof.
//
// Unit tests can prove the routing laws, but they cannot prove that a canvas
// actually receives a mouse stream, that a parked form keeps its focused DOM
// node, or that an airborne card carries its measured shadow. This gate uses
// the public lab routes as a consumer would: one capability-enabled browser,
// real coordinates, DOM outcomes and rendered scene state.
//
// Each case logs its time, and the hard deadline names the case it stopped,
// writing the fault report so far. CI runs the gate as two parts on separate
// runners, each under its own deadline (parts.mjs). A run under a fault runs only the cases
// that fault names (faults.mjs). On 2026-12-16 every fault step reran the
// whole gate, taking 250–300 s on CI against the 300 s deadline, and main's
// outside-press-acts step hit that deadline with no report.

import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { flightReady } from '../flightBoard.mjs'
import { walkFlight } from './flight.mjs'
import { walkGenie } from './genie.mjs'
import { checkBurstDrags, checkSettleFocus, GENIE_BURST_DRAGS, GENIE_SETTLE_FOCUS } from './genie-flick.mjs'
import { walkKnobs } from './knobs-pointer.mjs'
import { explode, glass, logo, optics, tweaks, workspace } from './other-scenes.mjs'
import { walkPhoneHeader } from './phoneHeader.mjs'
import { walkTouchTargets } from './touchTargets.mjs'
import { walkBarWordmark } from './barWordmark.mjs'
import { walkTweakPanel } from './tweakPanel.mjs'
import { createServer } from 'vite'
import { waitForSurfaceInput } from '../surfaceInput.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { writeFaultReport } from '../faultReport.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'
import { faultGate } from './faults.mjs'
import { BAR_WORDMARK, labCases, labParts, OTHER_SCENES, partOf, TOUCH_TARGETS, TWEAK_PANEL } from './parts.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const chromePath = findChrome()
const strict = process.env.STRICT_CAPABILITY === '1'
// The tweak panel is shared, so one scene's fields carry the Undo checks.
// Plume's footer line is empty at rest; Marble Hand's shows a hint that
// Reset's shorter message replaces.
const TWEAK_PANEL_SCENES = [{ scene: 'plume', undo: true, hint: false }, { scene: 'marble-hand', undo: false, hint: true }]

function skip(reason) {
  const message = `lab-interactions gate SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : message)
  process.exit(strict ? 1 : 0)
}

// LAB_FAULT=<name> serves the lab with one behavior broken
// (sourcePatches.mjs), and the fault report says which steps caught it.
const fault = process.env.LAB_FAULT || null
if (fault && !Object.hasOwn(faults, fault)) {
  console.error(`lab-interactions gate: LAB_FAULT must be one of ${Object.keys(faults).join(', ')}`)
  process.exit(1)
}
// LAB_PART=flight|rest runs one of the gate's two parts (parts.mjs); unset runs both.
const part = process.env.LAB_PART ?? null
if (part !== null && !Object.hasOwn(labParts, part)) {
  console.error(`lab-interactions gate: LAB_PART must be one of ${Object.keys(labParts).join(', ')}`)
  process.exit(1)
}
for (const label of labCases) partOf(labParts, label)

if (!chromePath) skip('no Chrome executable found (set CHROME_PATH)')

const faultCases = fault ? faultGate.faults[fault]?.cases : null
const runs = (label) => {
  const owner = partOf(labParts, label)
  return (!part || owner === part) && (!faultCases || faultCases.includes(label))
}
const labFault = sourcePatchPlugin('lab-fault', sourcePatches.filter((patch) => patch.edits.every((edit) => edit.when)), () => ({ fault }))
const cases = []
const problems = []
let running = { name: 'browser launch', label: 'setup' }

/** Runs one part of a case, logging its time and naming it as running for the deadline. */
async function timed(name, body, label = name) {
  running = { name, label }
  const started = performance.now()
  await body()
  console.log(`lab-interactions: ${name} took ${((performance.now() - started) / 1000).toFixed(1)} s`)
}

/** Runs one case and reports the problems it added as its failure. */
async function runCase(label, body) {
  partOf(labParts, label)
  const before = problems.length
  await timed(label, body)
  cases.push({ label, failure: problems.slice(before).join('; ') || null })
}

// The gate's whole run, from launch to teardown, on CI's software WebGPU.
const DEADLINE_S = 300

let browser
let server
const deadline = setTimeout(() => {
  const where = running.name === running.label ? running.name : `${running.label} (${running.name})`
  console.error(`lab-interactions gate: hard ${DEADLINE_S} s deadline hit during ${where}`)
  writeFaultReport(fault, [...cases, { label: running.label, failure: `${where} was still running at the gate's hard ${DEADLINE_S} s deadline` }])
  process.exit(1)
}, DEADLINE_S * 1000)

try {
  browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  })
  const probe = await browser.newPage()
  const capable = await probe.evaluate(
    () => 'drawElementImage' in document.createElement('canvas').getContext('2d'),
  )
  await probe.close()
  if (!capable) skip(`Chrome at ${chromePath} has no drawElementImage`)

  server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 }, plugins: [labFault] })
  await server.listen()
  const port = server.httpServer.address().port
  const errors = []
  let page

  // Wait for a condition instead of guessing at a delay. Returns false on
  // timeout rather than throwing, so the caller reports what it actually saw.
  const settle = async (fn, timeout = 5_000, ...args) => {
    try {
      await page.waitForFunction(fn, { timeout, polling: 'raf' }, ...args)
      return true
    } catch {
      return false
    }
  }
  // A canvas element exists long before the route behind it can be driven, so
  // each route names the handle its own checks read first.
  const ready = {
    // The shared room mounts each scene behind one Suspense boundary, and each
    // signal below commits only when that boundary resolves. Workspace waits on
    // its environment map. Explode's plates come from a HUD that `&bare` never
    // renders, leaving its scene graph legitimately empty, so its drag target,
    // the default OrbitControls, says it is up. Glass has no controls and
    // publishes its own handle.
    workspace: () => Boolean(window.__r3f?.scene?.environment),
    explode: () => Boolean(window.__r3f?.get().controls),
    glass: () => Boolean(window.__glass),
    // Knobs and optics run their own canvases, with no shared room to wait on.
    knobs: () => Boolean(window.__r3f?.scene?.children?.length),
    optics: () => Boolean(window.__r3f?.scene?.getObjectByName('optics-rail-loupe')),
    // Genie's windows are page DOM; the scene is up once its prewarm settles.
    genie: () => ['ready', 'off'].includes(document.querySelector('.gen-page')?.dataset.geniePrewarm),
    flight: flightReady,
    // Logo runs its own canvas and hangs nothing on window.
    logo: () => Boolean(document.querySelector('.logo-word')?.getAttribute('data-phase') && document.querySelector('button[data-renderer="gl"]')),
  }
  const go = async (scene, { hasTouch = false, framed = false, viewport = { width: 1200, height: 820, deviceScaleFactor: 1 } } = {}) => {
    await page?.close()
    page = await browser.newPage()
    await page.setViewport({ ...viewport, hasTouch })
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('response', response => { if (response.status() >= 400 && new URL(response.url()).pathname !== '/favicon.ico') errors.push(`HTTP ${response.status()} ${response.url()}`) })
    page.on('requestfailed', request => { if (new URL(request.url()).pathname !== '/favicon.ico') errors.push(`${request.failure()?.errorText} ${request.url()}`) })
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) {
        errors.push(message.text())
      }
    })
    await page.goto(`http://localhost:${port}/?scene=${scene}&${framed ? 'framed' : 'bare'}`, { waitUntil: 'load' })
    await page.waitForSelector({ flight: '.l14-card', logo: '.logo-word', genie: '.gen-page' }[scene] ?? 'canvas[data-engine]', { timeout: 20_000 })
    if (!(await settle(ready[scene], 30_000))) problems.push(`${scene} never finished mounting`)
  }
  const sourcePoint = async (sourceName, objectName, selector) => {
    // The parked DOM the point is measured FROM and the mesh it is measured
    // ONTO arrive on different clocks; projecting before both are up returns
    // null, which reads as a missing control rather than a slow one.
    await settle(
      ({ sourceName, objectName, selector }) =>
        Boolean(
          document
            .querySelector(`[data-munari-source-host][data-munari-surface="${sourceName}"]`)
            ?.querySelector(selector) && window.__r3f?.scene?.getObjectByName(objectName),
        ),
      5_000,
      { sourceName, objectName, selector },
    )
    await waitForSurfaceInput(page, objectName)
    return page.evaluate(
      ({ sourceName, objectName, selector }) => {
        const host = document.querySelector(
          `[data-munari-source-host][data-munari-surface="${sourceName}"]`,
        )
        const target = host?.querySelector(selector)
        const object = window.__r3f?.scene?.getObjectByName(objectName)
        if (!host || !target || !object?.geometry) return null
        object.geometry.computeBoundingBox()
        const box = object.geometry.boundingBox
        if (!box) return null
        const hostRect = host.getBoundingClientRect()
        const targetRect = target.getBoundingClientRect()
        if (hostRect.width <= 0 || hostRect.height <= 0 || targetRect.width <= 0 || targetRect.height <= 0) return null
        const u = (targetRect.left + targetRect.width / 2 - hostRect.left) / hostRect.width
        const v = (targetRect.top + targetRect.height / 2 - hostRect.top) / hostRect.height
        const point = object.position.clone().set(
          box.min.x + (box.max.x - box.min.x) * u,
          box.max.y - (box.max.y - box.min.y) * v,
          0,
        )
        object.localToWorld(point)
        point.project(window.__r3f.camera)
        const canvas = window.__r3f.gl.domElement.getBoundingClientRect()
        return {
          x: canvas.left + ((point.x + 1) / 2) * canvas.width,
          y: canvas.top + ((1 - point.y) / 2) * canvas.height,
        }
      },
      { sourceName, objectName, selector },
    )
  }
  const ctx = { go, settle, sourcePoint, problems, runs, runCase, timed, get page() { return page } }

  if (runs(OTHER_SCENES)) {
    const before = problems.length
    for (const [name, scene] of Object.entries({ workspace, glass, optics, explode, genie: walkGenie, logo, tweaks })) await timed(name, () => scene(ctx), 'other scenes')
    await timed('phone header', () => walkPhoneHeader({ browser, server, port, problems }), 'other scenes')
    cases.push({ label: OTHER_SCENES, failure: problems.slice(before).join('; ') || null })
  }
  if (runs(GENIE_BURST_DRAGS)) await runCase(GENIE_BURST_DRAGS, () => checkBurstDrags(ctx))
  if (runs(GENIE_SETTLE_FOCUS)) await runCase(GENIE_SETTLE_FOCUS, () => checkSettleFocus(ctx))
  await walkKnobs(ctx)
  await walkFlight(ctx)
  if (runs(TOUCH_TARGETS)) await runCase(TOUCH_TARGETS, async () => problems.push(...await walkTouchTargets({ browser, server, port })))
  if (runs(BAR_WORDMARK)) await runCase(BAR_WORDMARK, async () => problems.push(...await walkBarWordmark({ browser, server, port })))
  if (runs(TWEAK_PANEL)) await runCase(TWEAK_PANEL, async () => problems.push(...await walkTweakPanel({ browser, port, scenes: TWEAK_PANEL_SCENES })))

  if (cases.length === 0) problems.push(`lab-interactions: LAB_PART ${part} and LAB_FAULT ${fault} selected no case, so the run observed nothing`)
  cases.push({ label: 'page errors', failure: errors.join('; ') || null })
  if (errors.length) problems.push(...errors.map((error) => `page error: ${error}`))
  if (problems.length) {
    console.error(`lab-interactions gate FAILED (${problems.length})`)
    for (const problem of problems) console.error(`  - ${problem}`)
    process.exitCode = 1
  } else {
    console.log('lab-interactions gate PASSED')
  }
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}
writeFaultReport(fault, cases)
