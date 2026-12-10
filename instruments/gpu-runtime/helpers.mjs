// Shared idle-settlement and selection helpers for `instruments/gpu-runtime/` WebGPU gate.
//
// Ownership: `instruments/gpu-runtime/` Linux SwiftShader + hardware WebGPU checks.

import assert from 'node:assert/strict'
import path from 'node:path'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const FLIGHT_HEADER_TEXT = '.gpu-flight-header span'
// The renderer's canvas is the SurfaceCanvas wrapper's own child. Three
// 448x308 offscreen canvases precede it in document order (measured
// 2026-12-09), and their pointer-events is always none, so a bare
// '.gpu-studio-root canvas' made the pointer-events checks pass vacuously.
const SCENE_CANVAS = '.gpu-studio-root > div > canvas'
const BACKWARD_SELECTION = { kept: true, anchorOffset: 10, focusOffset: 2 }

async function selectFlightHeaderBackward(page) {
  await page.evaluate((selector, { anchorOffset, focusOffset }) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const text = document.querySelector(selector)?.firstChild
    if (!text) throw new Error('The flight card header has no text to select')
    getSelection().setBaseAndExtent(text, anchorOffset, text, focusOffset)
  }, FLIGHT_HEADER_TEXT, BACKWARD_SELECTION)
}

async function readFlightHeaderSelection(page) {
  return page.evaluate((selector) => {
    const selection = getSelection()
    const text = document.querySelector(selector)?.firstChild
    const kept = Boolean(text) && selection.anchorNode === text && selection.focusNode === text
    return { kept, anchorOffset: selection.anchorOffset, focusOffset: selection.focusOffset }
  }, FLIGHT_HEADER_TEXT)
}

async function toggleFlight(page, presentation) {
  // A scripted click: a pointer press would move the selection itself.
  await page.$eval('[data-testid="flight-toggle"]', (button) => button.click())
  await page.waitForFunction((next) => window.__gpuStudio?.presentation() === next, { timeout: 10_000 }, presentation)
}

export function scenePointerEvents(page) {
  return page.evaluate((selector) => document.querySelector(selector)?.style.pointerEvents ?? '', SCENE_CANVAS)
}

/**
 * A backward selection inside the flight card keeps both ends across a land
 * and a lift. A move collapses the selection unless `moveRetained` holds it.
 * Starts and ends with the card in the scene.
 */
export async function checkFlightSelectionRetained(page) {
  await selectFlightHeaderBackward(page)
  await toggleFlight(page, 'page')
  const afterLand = await readFlightHeaderSelection(page)
  assert.deepEqual(afterLand, BACKWARD_SELECTION, 'The flight card lost its text selection when it landed')
  await selectFlightHeaderBackward(page)
  await toggleFlight(page, 'scene')
  await page.waitForFunction(() => (window.__gpuStudio?.stats().workClaims ?? 1) === 0, { timeout: 10_000 })
  const afterLift = await readFlightHeaderSelection(page)
  assert.deepEqual(afterLift, BACKWARD_SELECTION, 'The flight card lost its text selection when it lifted')
  await page.evaluate(() => getSelection().removeAllRanges())
  return { afterLand, afterLift }
}

export async function waitForStudioIdle(page) {
  await page.waitForFunction(() => {
    const s = window.__gpuStudio?.stats?.()
    return Boolean(s && s.renderCount > 0 && s.workClaims === 0)
  }, { timeout: 10_000 })
  const deadline = Date.now() + 2500
  let settled = false
  let last0 = 0
  let last1 = 0
  while (Date.now() < deadline) {
    const r0 = await page.evaluate(() => window.__gpuStudio?.stats?.())
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    )
    await sleep(200)
    const r1 = await page.evaluate(() => window.__gpuStudio?.stats?.())
    last0 = r0?.renderCount ?? 0
    last1 = r1?.renderCount ?? 0
    if (r0 && r1 && r1.renderCount === r0.renderCount && r1.workClaims === 0) {
      settled = true
      break
    }
  }
  assert.ok(settled, `gpu-studio did not settle within 2500ms (renders ${last0} -> ${last1})`)
}

/** Serves each route's fixture module, beside this file, as a page from the lab's Vite server. */
export function fixturePagePlugin(name, routes, background = '#fff') {
  const html = (file) => `<!doctype html><link rel="icon" href="data:,"><body style="margin:0;background:${background}"><div id="root"></div><script type="module" src="/@fs/${path.join(import.meta.dirname, file)}"></script></body>`
  return {
    name,
    configureServer(srv) {
      for (const [route, file] of Object.entries(routes)) srv.middlewares.use(route, async (req, res, next) => {
        try {
          const page = await srv.transformIndexHtml(req.originalUrl || route, html(file))
          res.setHeader('Content-Type', 'text/html')
          res.end(page)
        } catch (err) {
          next(err)
        }
      })
    },
  }
}
