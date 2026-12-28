// Shared idle-settlement and selection helpers for `instruments/gpu-runtime/` WebGPU gate.
//
// Ownership: `instruments/gpu-runtime/` Linux SwiftShader + hardware WebGPU checks.

import assert from 'node:assert/strict'
import path from 'node:path'
import { assertCanvasSettles, waitForCanvasCondition, waitForCanvasFrameAfter, waitForCanvasSettle } from '../gpuSettle.mjs'
import { servePages } from '../fixturePage.mjs'
import { decodePng } from '../quality/png.mjs'

const FLIGHT_HEADER_TEXT = '.gpu-flight-header span'
// The renderer's canvas is the SurfaceCanvas wrapper's own child. Three
// 448x308 offscreen canvases precede it in document order (measured
// 2026-12-09), and their pointer-events is always none, so a bare
// '.gpu-studio-root canvas' made the pointer-events checks pass vacuously.
const SCENE_CANVAS = '.gpu-studio-root > div > canvas'
const BACKWARD_SELECTION = { kept: true, anchorOffset: 10, focusOffset: 2 }
// The card's background, inside its padding, read off the page as composited.
// Neither the page slot nor a canvas that drew nothing shows it.
const CARD_RGB = [0xe8, 0xe8, 0xf0]
const CARD_LEVELS = 12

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
  await waitForFrameAfter(
    page,
    `Flight card ${presentation === 'scene' ? 'lift' : 'landing'}`,
    // A scripted click: a pointer press would move the selection itself.
    () => page.$eval('[data-testid="flight-toggle"]', (button) => button.click()),
    (next) => window.__gpuStudio?.presentation() === next,
    { args: [presentation] },
  )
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
  await waitForStudio(page, 'Flight card lift work', () => (window.__gpuStudio?.stats().workClaims ?? 1) === 0)
  const afterLift = await readFlightHeaderSelection(page)
  assert.deepEqual(afterLift, BACKWARD_SELECTION, 'The flight card lost its text selection when it lifted')
  await page.evaluate(() => getSelection().removeAllRanges())
  return { afterLand, afterLift }
}

const readStudioStats = (page) => () => page.evaluate(() => window.__gpuStudio?.stats?.())

/** Waits for `condition`, a page function, while the studio canvas keeps drawing. */
export function waitForStudio(page, label, condition, options) {
  return waitForCanvasCondition(page, readStudioStats(page), label, condition, options)
}

/** Runs `request`, then waits for a studio frame drawn after it, no frame pending, and `condition` (see waitForCanvasFrameAfter). */
export function waitForFrameAfter(page, label, request, condition, options) {
  return waitForCanvasFrameAfter(page, readStudioStats(page), label, request, condition, options)
}

export async function waitForStudioIdle(page) {
  await waitForCanvasSettle(page, readStudioStats(page), 'gpu-studio', 2500)
}

/**
 * Waits for the studio canvas to settle after a frame drawn after `request`,
 * then asserts it draws nothing for half a second. Returns the frames drawn
 * in that half second.
 */
export function assertStudioIdle(page, label, request) {
  return assertCanvasSettles(page, readStudioStats(page), label, { budgetMs: 2500, idleMs: 500, request })
}

/** Serves each route's fixture module, beside this file, as a page from the lab's Vite server. */
export function fixturePagePlugin(name, routes, background = '#fff') {
  const html = (file) => `<!doctype html><link rel="icon" href="data:,"><body style="margin:0;background:${background}"><div id="root"></div><script type="module" src="/@fs/${path.join(import.meta.dirname, file)}"></script></body>`
  return servePages(name, Object.fromEntries(Object.entries(routes).map(([route, file]) => [route, html(file)])))
}

/** The composited pixel inside the padding of a card whose box starts at `x`, `y`, and whether it is the card's color. */
export async function cardShownAt(page, { x, y }) {
  const png = await page.screenshot({ clip: { x: x + 8, y: y + 8, width: 1, height: 1 }, captureBeyondViewport: false })
  const rgb = [...decodePng(Buffer.from(png)).data.subarray(0, 3)]
  return { rgb, shown: rgb.every((value, i) => Math.abs(value - CARD_RGB[i]) <= CARD_LEVELS) }
}
