// Fixture-page checks for `gate:gpu` — each serves its own page from the
// lab's Vite server and drives it in the gate's WebGPU browser.
//
// Ownership: `run.mjs` owns the server and the browser; each check module
// owns its fixture, its faults and its assertions.

import { canvasMoveFixturePlugin, checkCanvasMove } from './canvasMoveCheck.mjs'
import { canvasUnmountFixturePlugin, checkCanvasUnmount } from './canvasUnmountCheck.mjs'
import { captureFidelityFixturePlugin, checkCaptureFidelity } from './captureFidelityCheck.mjs'
import { checkHandoffRing } from './captureFidelityHandoff.mjs'
import { checkDeviceScale } from './deviceScaleCheck.mjs'
import { checkElementSurface, elementSurfaceFixturePlugin } from './elementSurfaceCheck.mjs'
import { checkElementSurfaceTracking } from './elementSurfaceTracking.mjs'
import { checkFramePacing } from './framePacingCheck.mjs'
import { checkRemovalSites, removalSitesFixturePlugin } from './removalSitesCheck.mjs'
import { checkScaledAncestor } from './scaledAncestorCheck.mjs'
import { checkSurfaceUnmount } from './surfaceUnmountCheck.mjs'
import { checkFrameStep, frameStepFixturePlugin } from './frameStepCheck.mjs'
import { checkTouchRelease, touchReleaseFixturePlugin } from './touchReleaseCheck.mjs'

export const fixturePlugins = [canvasMoveFixturePlugin, canvasUnmountFixturePlugin, captureFidelityFixturePlugin, elementSurfaceFixturePlugin, frameStepFixturePlugin, removalSitesFixturePlugin, touchReleaseFixturePlugin]

// Named for the key each result takes in the gate's output, which
// GPU_RUNTIME_ONLY selects by (run.mjs).
export const fixtureSteps = [
  ['canvasUnmount', (browser, baseUrl, dpr) => checkCanvasUnmount(browser, baseUrl, dpr)],
  ['surfaceUnmount', (browser, baseUrl, dpr) => checkSurfaceUnmount(browser, baseUrl, dpr)],
  ['captureFidelity', async (browser, baseUrl) => ({ ...(await checkCaptureFidelity(browser, baseUrl)), ...(await checkHandoffRing(baseUrl)) })],
  ['elementSurface', checkElementSurface],
  ['elementSurfaceTracking', checkElementSurfaceTracking],
  ['deviceScale', checkDeviceScale],
  ['scaledAncestor', checkScaledAncestor],
  ['touchRelease', checkTouchRelease],
  ['canvasMove', checkCanvasMove],
  ['removalSites', checkRemovalSites],
  ['frameStep', checkFrameStep],
  ['framePacing', checkFramePacing],
]
