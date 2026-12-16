// Lab interaction acceptance — real pointer, focus, and handoff proof.
//
// Unit tests can prove the routing laws, but they cannot prove that a canvas
// actually receives a mouse stream, that a parked form keeps its focused DOM
// node, or that an airborne card carries its measured shadow. This gate uses
// the public lab routes as a consumer would: one capability-enabled browser,
// real coordinates, DOM outcomes and rendered scene state. Logo visibility
// samples check CSS ownership; they do not read compositor pixels.

import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { flightReady } from '../flightBoard.mjs'
import { walkFlight } from './flight.mjs'
import { walkGenie } from './genie.mjs'
import { walkPhoneHeader } from './phoneHeader.mjs'
import { walkTouchTargets } from './touchTargets.mjs'
import { createServer } from 'vite'
import { waitForSurfaceInput } from '../surfaceInput.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { writeFaultReport } from '../faultReport.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const chromePath = findChrome()
const strict = process.env.STRICT_CAPABILITY === '1'
// A wait for Logo's renderer switch, not a latency budget. The switch to 3D
// took 0.4–0.7 s on m2 and 3.9 s on the hosted runner's software renderer
// (2026-12-01); a 3 s wait failed there.
const LOGO_HANDOFF_TIMEOUT_MS = 30_000
// Frames sampled after the switch back, where page letters reappear.
const RETURN_FRAMES = 30

function skip(reason) {
  const message = `lab-interactions gate SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : message)
  process.exit(strict ? 1 : 0)
}

if (!chromePath) skip('no Chrome executable found (set CHROME_PATH)')

// LAB_FAULT=<name> serves the lab with one behavior broken
// (sourcePatches.mjs), and the fault report says which steps caught it.
const fault = process.env.LAB_FAULT || null
if (fault && !Object.hasOwn(faults, fault)) {
  console.error(`lab-interactions gate: LAB_FAULT must be one of ${Object.keys(faults).join(', ')}`)
  process.exit(1)
}
const labFault = sourcePatchPlugin('lab-fault', sourcePatches.filter((patch) => patch.edits.every((edit) => edit.when)), () => ({ fault }))
const cases = []

let browser
let server
const deadline = setTimeout(() => {
  console.error('lab-interactions gate: hard 300s deadline hit')
  process.exit(1)
}, 300_000)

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

  const problems = []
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
    logo: () =>
      Boolean(
        document.querySelector('.logo-word')?.getAttribute('data-phase') &&
          [...document.querySelectorAll('button')].some((b) => b.textContent === 'Tweaks'),
      ),
  }
  const go = async (scene, { hasTouch = false } = {}) => {
    await page?.close()
    page = await browser.newPage()
    await page.setViewport({ width: 1200, height: 820, deviceScaleFactor: 1, hasTouch })
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('response', response => { if (response.status() >= 400 && new URL(response.url()).pathname !== '/favicon.ico') errors.push(`HTTP ${response.status()} ${response.url()}`) })
    page.on('requestfailed', request => { if (new URL(request.url()).pathname !== '/favicon.ico') errors.push(`${request.failure()?.errorText} ${request.url()}`) })
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) {
        errors.push(message.text())
      }
    })
    await page.goto(`http://localhost:${port}/?scene=${scene}&bare`, { waitUntil: 'load' })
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
  const drag = async (from, to) => {
    await page.mouse.move(from[0], from[1])
    await page.mouse.down()
    await page.mouse.move(to[0], to[1], { steps: 8 })
    await page.mouse.up()
  }
  const changed = (a, b) => a.some((value, index) => Math.abs(value - b[index]) > 1e-3)

  // Workspace: real focus enters a real field, a relayed click changes it,
  // and a panel drag cannot strand the camera controls disabled.
  await go('workspace')
  // The reroute happens on the canvas's own focus event, so the interior
  // control has to exist BEFORE focus is handed over — waiting afterwards
  // would never recover, because the event has already been handled.
  if (!(await settle(() =>
    Boolean(document.querySelector('[data-munari-surface="workspace-pr"] input')),
  ))) {
    problems.push('workspace source published no control to route focus into')
  }
  await page.evaluate(() => document.querySelector('canvas[data-engine]')?.focus())
  const routed = await settle(
    () =>
      document.activeElement?.tagName === 'INPUT' &&
      window.__focusScene?.locate?.().level === 'interior',
    2_000,
  )
  if (!routed) {
    const focus = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      level: window.__focusScene?.locate?.().level,
    }))
    problems.push(
      `focusing the workspace canvas left focus at ${JSON.stringify(focus)}, not an interior control`,
    )
  }
  const workspace = await sourcePoint('workspace-pr', 'workspace-pr', 'input')
  if (!workspace) problems.push('workspace did not expose a projected checkbox')
  else {
    const before = await page.$eval('[data-munari-surface="workspace-pr"] input', (el) => el.checked)
    await page.mouse.click(workspace.x, workspace.y)
    const after = await page.$eval('[data-munari-surface="workspace-pr"] input', (el) => el.checked)
    if (before === after) problems.push('workspace Surface click did not reach its checkbox')
  }
  await page.evaluate(() => { window.__workspace.setMotion('instant'); window.__workspace.approach('pr') })
  await settle(() => !window.__workspaceRig().tweening && window.__workspaceRig().enabled)
  const panel = await page.evaluate(() => {
    const group = window.__r3f.scene.getObjectByName('workspace-pr')?.parent
    const handle = group?.children.find(child => child.geometry?.type === 'BoxGeometry')
    if (!handle) return null
    const point = handle.getWorldPosition(handle.position.clone()).project(window.__r3f.camera)
    const canvas = window.__r3f.gl.domElement.getBoundingClientRect()
    return { position: group.position.toArray(), x: canvas.left + (point.x + 1) * canvas.width / 2, y: canvas.top + (1 - point.y) * canvas.height / 2 }
  })
  if (!panel) problems.push('workspace did not expose its panel drag handle')
  else {
    await page.mouse.move(panel.x, panel.y)
    await page.mouse.down()
    if (await page.evaluate(() => window.__workspaceRig?.().enabled) !== false) problems.push('workspace panel press did not acquire the drag')
    await page.mouse.move(panel.x - 110, panel.y + 70, { steps: 8 })
    await page.mouse.up()
    const after = await page.evaluate(() => window.__r3f.scene.getObjectByName('workspace-pr').parent.position.toArray())
    if (!changed(panel.position, after)) problems.push('workspace panel handle did not move its panel')
  }
  const recovered = await page.evaluate(() => window.__workspaceRig?.().enabled)
  if (recovered !== true) problems.push('workspace panel drag left OrbitControls disabled')
  const workspaceCamera = await page.evaluate(() => window.__r3f.camera.position.toArray())
  await drag([60, 760], [170, 700])
  const workspaceMoved = await page.evaluate(() => window.__r3f.camera.position.toArray())
  if (!changed(workspaceCamera, workspaceMoved)) problems.push('workspace camera did not move on canvas drag')

  // Glass: pointer movement drives parallax and an actual press reaches the
  // nested DOM button through the transparent material.
  await go('glass')
  await page.mouse.move(100, 100)
  // Opposite pointer positions must move the camera to opposite sides.
  // Damping toward one stale target cannot satisfy the return trip.
  if (!await settle(() => window.__r3f.camera.position.x < -1e-3, 3_000)) problems.push('glass camera did not follow the pointer left')
  await page.mouse.move(1100, 700)
  if (!await settle(() => window.__r3f.camera.position.x > 1e-3, 3_000)) problems.push('glass camera did not follow the pointer right')
  await page.mouse.move(100, 100)
  if (!await settle(() => window.__r3f.camera.position.x < -1e-3, 3_000)) problems.push('glass camera did not follow the pointer back left')
  const glass = await sourcePoint('glass-pill', 'glass-pill', 'button')
  if (!glass) problems.push('glass did not expose the CTA hit point')
  else {
    const before = await page.evaluate(() => window.__glass.glows().length)
    await page.mouse.move(glass.x, glass.y)
    await page.mouse.down()
    const struck = await settle((count) => window.__glass.glows().length > count, 2_000, before)
    await page.mouse.up()
    if (!struck) problems.push('glass CTA press did not reach its DOM button')
  }

  // Knobs and Optics are full-scene canvases, not overlay routes. Their
  // controls prove SurfaceCanvas keeps normal R3F input when it is not in
  // `surfaces` pointer mode.
  await go('knobs')
  const knob = await sourcePoint(
    'knobs-panel',
    'knobs-panel-surface',
    '[data-munari-anchor="toggle:power"]',
  )
  if (!knob) problems.push('knobs did not expose the power toggle hit point')
  else {
    const selector = '[data-munari-surface="knobs-panel"] [data-munari-anchor="toggle:power"]'
    const before = await page.$eval(selector, (el) => el.getAttribute('aria-pressed'))
    await page.mouse.click(knob.x, knob.y)
    const after = await page.$eval(selector, (el) => el.getAttribute('aria-pressed'))
    if (before === after) problems.push('knobs Surface click did not toggle power')
  }

  await go('optics')
  const loupe = await page.evaluate(() => {
    const object = window.__r3f.scene.getObjectByName('optics-rail-loupe')
    if (!object) return null
    const point = object.getWorldPosition(object.position.clone()).project(window.__r3f.camera)
    const canvas = window.__r3f.gl.domElement.getBoundingClientRect()
    return {
      x: canvas.left + ((point.x + 1) / 2) * canvas.width,
      y: canvas.top + ((1 - point.y) / 2) * canvas.height,
    }
  })
  if (!loupe) problems.push('optics did not expose the loupe rail')
  else {
    const before = await page.$eval('.opt-readout h2', element => element.textContent)
    if (before !== 'nothing in hand') problems.push('optics did not begin with an empty hand')
    await page.mouse.click(loupe.x, loupe.y)
    await page.waitForFunction(() => document.querySelector('.opt-readout h2')?.textContent === "printer's loupe")
  }

  await go('explode')
  const explodeA = await page.evaluate(() => window.__r3f.camera.position.toArray())
  await drag([1080, 180], [970, 250])
  const explodeB = await page.evaluate(() => window.__r3f.camera.position.toArray())
  if (!changed(explodeA, explodeB)) problems.push('explode camera did not move on mouse drag')

  const beforeFlight = problems.length
  cases.push(...await walkFlight({ go, problems, get page() { return page } }))
  const flightProblems = problems.splice(beforeFlight)
  await walkGenie({ go, problems, get page() { return page } })
  await walkPhoneHeader({ browser, server, port, problems })
  const touchProblems = await walkTouchTargets({ browser, server, port })

  // Logo: each sampled CSS state must offer a visible presentation. The
  // observer samples every frame from before the switch to 3D until the page
  // has shown its letters for RETURN_FRAMES frames after the switch back, so
  // its evidence covers both handoffs however long the renderer takes.
  await go('logo')
  await page.evaluate(() => {
    const watch = { gaps: 0, total: 0, missingLetters: 0, phases: new Set(), returnedFrames: 0, running: true }
    window.__logoWatch = watch
    const frame = () => {
      if (!watch.running) return
      const letters = [...document.querySelectorAll('.logo-letter')]
      const canvas = document.querySelector('.logo-canvas')
      const phase = document.querySelector('.logo-word')?.dataset.phase
      watch.phases.add(phase)
      if (watch.phases.has('gl') && phase === 'page') watch.returnedFrames++
      if (letters.length) {
        watch.total++
        const pageHidden = letters.every(letter => getComputedStyle(letter).visibility === 'hidden')
        if (pageHidden && (!canvas || getComputedStyle(canvas).display === 'none' || getComputedStyle(canvas).visibility === 'hidden' || Number(getComputedStyle(canvas).opacity) < 0.01)) watch.gaps++
      } else watch.missingLetters++
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Tweaks').click())
  await page.waitForSelector('button[data-renderer="gl"]')
  await page.click('button[data-renderer="gl"]')
  if (!(await settle(() => document.querySelector('.logo-word')?.getAttribute('data-phase') === 'gl', LOGO_HANDOFF_TIMEOUT_MS))) {
    problems.push(`logo did not hand off to the 3D renderer within ${LOGO_HANDOFF_TIMEOUT_MS} ms`)
  } else {
    await page.click('button[data-renderer="html"]')
    if (!(await settle((frames) => window.__logoWatch.returnedFrames >= frames, LOGO_HANDOFF_TIMEOUT_MS, RETURN_FRAMES))) {
      problems.push(`logo did not show its page letters for ${RETURN_FRAMES} frames within ${LOGO_HANDOFF_TIMEOUT_MS} ms of the switch back`)
    }
  }
  const logo = await page.evaluate(() => {
    const watch = window.__logoWatch
    watch.running = false
    return { gaps: watch.gaps, total: watch.total, missingLetters: watch.missingLetters, phases: [...watch.phases] }
  })
  if (!logo.total || logo.missingLetters || !logo.phases.includes('gl') || !logo.phases.includes('page')) problems.push(`logo visibility observer missed its required states: ${JSON.stringify(logo)}`)
  if (logo.gaps !== 0) problems.push(`logo had ${logo.gaps}/${logo.total} invisible handoff frames`)

  cases.push({ label: 'other scenes', failure: problems.join('; ') || null })
  cases.push({ label: 'touch targets', failure: touchProblems.join('; ') || null })
  cases.push({ label: 'page errors', failure: errors.join('; ') || null })
  problems.unshift(...flightProblems)
  problems.push(...touchProblems)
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
