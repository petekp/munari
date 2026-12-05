// Fixture-page checks for `gate:gpu` — each serves its own page from the
// lab's Vite server and drives it in the gate's WebGPU browser.
//
// Ownership: `run.mjs` owns the server and the browser; each check module
// owns its fixture, its faults and its assertions.

import { canvasUnmountFixturePlugin, checkCanvasUnmount } from './canvasUnmountCheck.mjs'
import { captureFidelityFixturePlugin, checkCaptureFidelity } from './captureFidelityCheck.mjs'

export const fixturePlugins = [canvasUnmountFixturePlugin, captureFidelityFixturePlugin]

export async function checkFixtures(browser, baseUrl, dpr) {
  const canvasUnmount = await checkCanvasUnmount(browser, baseUrl, dpr)
  const captureFidelity = await checkCaptureFidelity(browser, baseUrl)
  return { canvasUnmount, captureFidelity }
}
