// Knobs resize alignment — live DOM layout and physical hardware agree.
//
// The panel crosses from a 721px one-column arrangement to a 463px
// two-column arrangement at 480px. On 2026-08-18 its slab resized in the
// pointer event but Surface anchors stayed on the previous geometry until a
// later frame. This probes every drag step, including that breakpoint.
// The same page then runs the panel-frame checks in panel-frame.mjs.
//
//   KNOBS_RESIZE_CAPTURE=snapdom  runs the lab with snapDOM capture
//   (`?capture=snapdom`) instead of the native engine
// KNOBS_RESIZE_CAPTURE=snapdom runs it on snapDOM. No fault is planted. When the
// log says UNVERIFIED carry, the run did not check a re-cut out of a held store.

import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { waitForSurfaceInput } from '../surfaceInput.mjs'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { hasDrawElementImage, skipRun } from '../capability.mjs'
import { installCanvasDrawClock } from '../canvasDraw.mjs'
import { anchorPoint, checkCarry, checkShortWindow } from './panel-frame.mjs'
import { checkNarrowWindow, checkPhone, checkShortTouchWindow } from './phone-frame.mjs'
import { checkShadeHoles } from './shade-holes.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'
import { collectPageErrors } from '../pageErrors.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const chromePath = findChrome()
const captureParam = process.env.KNOBS_RESIZE_CAPTURE ? `&capture=${process.env.KNOBS_RESIZE_CAPTURE}` : ''
const MAX_MARKER_ERROR = 24 // px; physical marker depth accounts for the resting offset
// px; how far the grip may stand from the hand dragging it. A grip on the
// berth edge stands still, so it misses by the hand's whole travel, up to 240.
const MAX_GRIP_LAG = 12

const skip = (reason) => skipRun('knobs-resize gate', reason)

if (!chromePath) skip('no Chrome executable found (set CHROME_PATH)')

async function checkAnchorGeometry(page) {
  const result = await page.evaluate(async () => {
    const mesh = window.__r3f.scene.getObjectByName('knobs-panel-surface')
    const anchors = mesh.children.filter(child => child.type === 'Group' && child.children.length)
    if (!anchors.length) throw new Error('No Surface anchors were mounted')
    const original = mesh.geometry
    // A canvas on a slow GPU skips frames while two are unfinished
    // (decisions.md #116), so each change waits for a frame the canvas drew.
    const frame = async () => {
      const after = performance.now()
      window.__r3f.invalidate()
      await globalThis.__canvasDrawn.after(after, window.__r3f.gl.domElement)
    }
    const positions = () => anchors.map(anchor => anchor.position.toArray())
    const rows = []
    const slabSize = () => [mesh.geometry.parameters?.width, mesh.geometry.parameters?.height]
    const startSize = slabSize()
    const record = (name, expected) => {
      const actual = positions()
      const errors = actual.map((point, i) => Math.hypot(...point.map((value, axis) => value - expected[i][axis])))
      const error = Math.max(...errors)
      const worst = errors.indexOf(error)
      rows.push({
        name,
        anchors: actual.length,
        error,
        ...(error > 1e-6 && {
          worst: anchors[worst].name || `anchor ${worst}`,
          expected: expected[worst],
          actual: actual[worst],
          slab: { atStart: startSize, now: slabSize() },
        }),
      })
    }
    // The sweep's last layout reaches the anchors a commit or more after
    // its drawn frame, so the baseline is taken once three drawn frames
    // agree on every anchor.
    let settleFrames = 0
    let still = 0
    let previous = JSON.stringify(positions())
    while (still < 3) {
      if (settleFrames > 120) throw new Error('Surface anchors never held still')
      await frame()
      settleFrames++
      const current = JSON.stringify(positions())
      still = current === previous ? still + 1 : 0
      previous = current
    }
    const before = positions()
    const uv = original.getAttribute('uv')
    const mirror = attribute => {
      for (let i = 0; i < attribute.count; i++) attribute.setX(i, 1 - attribute.getX(i))
    }
    mirror(uv)
    uv.needsUpdate = true
    await frame()
    record('updated UV coordinates', before.map(([x, y, z]) => [-x, y, z]))
    const restored = uv.clone()
    mirror(restored)
    original.setAttribute('uv', restored)
    await frame()
    record('replacement UV coordinates', before)
    const replaced = restored.clone()
    mirror(replaced)
    original.setAttribute('uv', replaced)
    await frame()
    record('replacement UV coordinates with the same version', before.map(([x, y, z]) => [-x, y, z]))

    const geometry = original.clone()
    const Position = original.getAttribute('position').constructor
    const UV = uv.constructor
    geometry.setAttribute('position', new Position([-50, 50, 0, 50, 50, 0, -50, -50, 0, 50, -50, 0, -50, 50, 20, 50, 50, 20, -50, -50, 20, 50, -50, 20], 3))
    geometry.setAttribute('uv', new UV([0, 1, 1, 1, 0, 0, 1, 0, 0, 1, 1, 1, 0, 0, 1, 0], 2))
    geometry.setAttribute('normal', new Position(Array.from({ length: 24 }, (_, i) => i % 3 === 2 ? 1 : 0), 3))
    geometry.setIndex([0, 2, 1, 2, 3, 1])
    mesh.geometry = geometry
    try {
      await frame()
      const firstPlane = positions()
      const index = geometry.getIndex()
      for (let i = 0; i < index.count; i++) index.setX(i, index.getX(i) + 4)
      index.needsUpdate = true
      await frame()
      record('updated triangle indices', firstPlane.map(([x, y, z]) => [x, y, z + 20]))
      const firstIndex = index.clone()
      for (let i = 0; i < firstIndex.count; i++) firstIndex.setX(i, firstIndex.getX(i) - 4)
      geometry.setIndex(firstIndex)
      await frame()
      record('replacement triangle indices', firstPlane)
      const secondIndex = firstIndex.clone()
      for (let i = 0; i < secondIndex.count; i++) secondIndex.setX(i, secondIndex.getX(i) + 4)
      geometry.setIndex(secondIndex)
      await frame()
      record('replacement triangle indices with the same version', firstPlane.map(([x, y, z]) => [x, y, z + 20]))
      const shifted = geometry.getAttribute('position').clone()
      for (let i = 0; i < shifted.count; i++) shifted.setXYZ(i, shifted.getX(i) + 11, shifted.getY(i) + 7, shifted.getZ(i) + 3)
      geometry.setAttribute('position', shifted)
      await frame()
      record('replacement positions with the same version', firstPlane.map(([x, y, z]) => [x + 11, y + 7, z + 23]))
    } finally {
      original.setAttribute('uv', restored)
      mesh.geometry = original
      geometry.dispose()
      await frame()
    }
    return { rows, settleFrames }
  })
  const { rows: observations, settleFrames } = result
  for (const observation of observations) {
    if (!Number.isFinite(observation.error) || observation.error > 1e-6)
      throw new Error(`knobs-resize: anchors ignored ${observation.name} (baseline after ${settleFrames} frames): ${JSON.stringify(observation)}`)
  }
  console.log(`knobs-resize: anchors held still after ${settleFrames} frames; geometry updates ${JSON.stringify(observations)}`)
}


let browser
let server
const errors = []
const deadline = armHardDeadline(import.meta.url, () => browser?.process()?.kill('SIGKILL'))

try {
  browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: CAPTURE_CHROME_ARGS,
  })
  const capable = await hasDrawElementImage(browser)
  if (!capable) {
    await browser.close()
    browser = null
    skip(`Chrome at ${chromePath} has no drawElementImage`)
  }

  server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
  await server.listen()
  const port = server.config.server.port ?? server.httpServer.address().port
  const page = await browser.newPage()
  await page.setViewport({ width: 1200, height: 820, deviceScaleFactor: 1 })
  collectPageErrors(page, errors)

  await page.evaluateOnNewDocument(installCanvasDrawClock)
  await page.goto(`http://localhost:${port}/?scene=knobs&probe=knobs-resize&bare${captureParam}`, {
    waitUntil: 'load',
  })
  await page.waitForFunction(
    () => Boolean(window.__r3f?.scene),
    { timeout: 20_000 },
  )

  await waitForSurfaceInput(page,'knobs-panel-surface')
  const resizePoint = await anchorPoint(page, 'panel:resize')
  if (!resizePoint) throw new Error('knobs-resize: missing resize handle')

  const sample = () =>
    page.evaluate(() => {
      const host = document.querySelector('[data-munari-surface="knobs-panel"]')
      const marker = host?.querySelector('[data-knobs-resize-marker="source"]')
      const mesh = window.__r3f.scene.getObjectByName('knobs-panel-surface')
      const hue = window.__r3f.scene.getObjectByName('probe:knob:hue')
      const readout = window.__r3f.scene.getObjectByName('knobs-readout-hue')
      const readoutSource = host?.querySelector('[data-munari-anchor="readout:hue"]')
      if (!host || !marker || !mesh || !hue || !readout || !readoutSource) return null
      mesh.geometry.computeBoundingBox()
      const box = mesh.geometry.boundingBox
      if (!box) return null
      const hostRect = host.getBoundingClientRect()
      const { camera, gl } = window.__r3f
      const canvas = gl.domElement.getBoundingClientRect()
      const onScreen = (point) => ({
        x: canvas.left + ((point.x + 1) / 2) * canvas.width,
        y: canvas.top + ((1 - point.y) / 2) * canvas.height,
      })
      const onSlab = (element) => {
        const rect = element.getBoundingClientRect()
        const u = (rect.left + rect.width / 2 - hostRect.left) / hostRect.width
        const v = (rect.top + rect.height / 2 - hostRect.top) / hostRect.height
        const point = mesh.position.clone().set(
          box.min.x + (box.max.x - box.min.x) * u,
          box.max.y - (box.max.y - box.min.y) * v,
          0,
        )
        return onScreen(mesh.localToWorld(point).project(camera))
      }
      // Projected here, after the drawn frame's callbacks have placed it.
      const drawnAt = (object) => onScreen(object.getWorldPosition(object.position.clone()).project(camera))
      const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
      return {
        width: hostRect.width,
        height: hostRect.height,
        geometry: { width: mesh.geometry.parameters.width, height: mesh.geometry.parameters.height },
        markerError: distance(onSlab(marker), drawnAt(hue)),
        readoutError: distance(onSlab(readoutSource), drawnAt(readout)),
      }
    })

  const samples = []
  await page.mouse.move(resizePoint.x, resizePoint.y)
  await page.mouse.down()
  for (const dx of [-70, -50, -30, -10, 10, 30, 50, 70, 90, 110, 130, 150, 170, 190, 210, 230, 250]) {
    await page.mouse.move(resizePoint.x - dx, resizePoint.y)
    // The first frame coalesces the pointer stream and commits one complete
    // layout. The sample waits for the first canvas frame after that commit,
    // which need not be the next one: a canvas on a slow GPU skips frames
    // while two are unfinished (decisions.md #116).
    const committedAt = await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => resolve(performance.now()))),
    )
    await page.evaluate((after) => globalThis.__canvasDrawn.after(after, window.__r3f.gl.domElement), committedAt)
    const next = await sample()
    if (!next) throw new Error(`knobs-resize: missing geometry or anchor observation at drag offset ${dx}`)
    const values = [next.width, next.height, next.geometry.width, next.geometry.height, next.markerError, next.readoutError]
    if (!values.every(Number.isFinite) || values.slice(0, 4).some(value => value <= 0))
      throw new Error(`knobs-resize: invalid sample at drag offset ${dx}: ${JSON.stringify(next)}`)
    const grip = await anchorPoint(page, 'panel:resize')
    samples.push({ ...next, dx, gripLag: grip ? Math.abs(grip.x - (resizePoint.x - dx)) : Number.NaN })
  }
  await page.mouse.up()
  await page.waitForFunction(
    () => Boolean(window.__r3f.scene.getObjectByName('knobs-readout-hue')),
    { timeout: 30_000 },
  )

  const problems = []
  // The grip is on the lower-left corner: widths are measured from the
  // press, so the first 70px step right narrows the default 320px panel
  // to 250px, and every step left widens it by the hand's travel.
  if (Math.abs(samples[0].width - 250) > 2)
    problems.push(`the first resize step measured ${samples[0].width}px, not 250px from the press`)
  if (new Set(samples.map(entry => entry.width)).size < 2)
    problems.push('the drag never changed the panel width')
  if (!samples.some(entry => entry.height > 500))
    problems.push('the probe never observed the one-column layout')
  if (!samples.some((entry) => entry.height < 500)) {
    problems.push(
      `the probe never crossed into the two-column layout (${samples.map((entry) => `${entry.width}×${entry.height}`).join(', ') || 'no samples'})`,
    )
  }
  const tracked = samples.filter((entry) => entry.width > 232 && entry.width < 560)
  const worstLag = Math.max(...tracked.map((entry) => entry.gripLag))
  if (!(worstLag <= MAX_GRIP_LAG))
    problems.push(`the resize grip stood ${worstLag.toFixed(1)}px from the hand (${tracked.map((entry) => `${entry.dx}:${entry.gripLag.toFixed(0)}`).join(' ')})`)
  else console.log(`knobs-resize: the grip stayed within ${worstLag.toFixed(1)}px of the hand over ${tracked.length} steps`)
  for (const [index, entry] of samples.entries()) {
    if (
      Math.abs(entry.width - entry.geometry.width) > 0.5 ||
      Math.abs(entry.height - entry.geometry.height) > 0.5
    ) {
      problems.push(
        `step ${index}: mesh ${entry.geometry.width}×${entry.geometry.height} differs from DOM ${entry.width}×${entry.height}`,
      )
    }
    if (entry.markerError > MAX_MARKER_ERROR) {
      problems.push(`step ${index}: hardware marker drifted ${entry.markerError.toFixed(1)}px`)
    }
    if (entry.readoutError > MAX_MARKER_ERROR) {
      problems.push(`step ${index}: readout drifted ${entry.readoutError.toFixed(1)}px`)
    }
  }
  await checkShadeHoles(page, problems)
  if (problems.length === 0) await checkAnchorGeometry(page)
  await checkCarry(page, problems)

  await page.setViewport({ width: 1200, height: 480, deviceScaleFactor: 1 })
  await page.reload({ waitUntil: 'load' })
  await page.waitForFunction(() => Boolean(window.__r3f?.scene), { timeout: 20_000 })
  await waitForSurfaceInput(page, 'knobs-panel-surface')
  await checkShortWindow(page, problems)

  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 })
  await page.reload({ waitUntil: 'load' })
  await page.waitForFunction(() => Boolean(window.__r3f?.scene), { timeout: 20_000 })
  await waitForSurfaceInput(page, 'knobs-panel-surface')
  await checkNarrowWindow(page, problems)

  // Puppeteer loads the page again itself when touch comes on. On a slow CI
  // runner a load takes about 6 s and a wait for the panel to rest about 5 s.
  const touch = { deviceScaleFactor: 1, isMobile: true, hasTouch: true }
  await page.setViewport({ width: 600, height: 500, ...touch })
  await page.waitForFunction(() => Boolean(window.__r3f?.scene), { timeout: 20_000 })
  await waitForSurfaceInput(page, 'knobs-panel-surface')
  await checkShortTouchWindow(page, problems)

  // The smallest phone each way leaves the panel the least room to lean. Each
  // load is then turned, sideways to upright and back, on a larger phone. The
  // turn waits until the canvas draws only on demand, 6 s after the last tap: a
  // panel that asked for no frame stopped 4.7 px past the window (2026-12-28).
  for (const [smallest, turned] of [
    [{ width: 667, height: 239 }, { width: 390, height: 664 }],
    [{ width: 375, height: 456 }, { width: 844, height: 318 }],
  ]) {
    await page.setViewport({ ...smallest, ...touch })
    await page.reload({ waitUntil: 'load' })
    await page.waitForFunction(() => Boolean(window.__r3f?.scene), { timeout: 20_000 })
    await waitForSurfaceInput(page, 'knobs-panel-surface')
    await checkPhone(page, problems, { leans: true })
    await page.waitForFunction(() => window.__r3f.get().frameloop === 'demand', { timeout: 30_000 })
    await page.setViewport({ ...turned, ...touch })
    await checkPhone(page, problems, { leans: false })
  }
  if (errors.length) problems.push(...errors.map((error) => `page error: ${error}`))

  if (problems.length) {
    console.error(`knobs-resize gate FAILED (${problems.length})`)
    for (const problem of problems) console.error(`  - ${problem}`)
    process.exitCode = 1
  } else {
    const maxError = Math.max(...samples.map((entry) => Math.max(entry.markerError, entry.readoutError)))
    console.log(
      `knobs-resize gate PASSED: ${samples.length} steps, max marker drift ${maxError.toFixed(1)}px`,
    )
  }
} catch (error) {
  // A wait that times out ends the run before the page errors are listed.
  for (const pageError of errors) console.error(`page error: ${pageError}`)
  throw error
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}
