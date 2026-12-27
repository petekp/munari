// Fixture-page checks for `gate:gpu` — each serves its own page from the
// lab's Vite server and drives it at the scale its viewport requests.
//
// Ownership: `run.mjs` owns the server and browsers. Each check module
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
  ['canvasUnmount', async (browserAt, baseUrl, dpr) => checkCanvasUnmount(await browserAt(dpr), baseUrl, dpr)],
  ['surfaceUnmount', async (browserAt, baseUrl, dpr) => checkSurfaceUnmount(await browserAt(dpr), baseUrl, dpr)],
  ['captureFidelity', async (browserAt, baseUrl) => ({ ...(await checkCaptureFidelity(browserAt, baseUrl)), ...(await checkHandoffRing(baseUrl)) })],
  ['elementSurface', checkElementSurface],
  ['elementSurfaceTracking', checkElementSurfaceTracking],
  ['deviceScale', async (browserAt, baseUrl) => checkDeviceScale(await browserAt(1), baseUrl)],
  ['scaledAncestor', async (browserAt, baseUrl) => checkScaledAncestor(await browserAt(2), baseUrl)],
  ['touchRelease', async (browserAt, baseUrl) => checkTouchRelease(await browserAt(1), baseUrl)],
  ['canvasMove', async (browserAt, baseUrl) => checkCanvasMove(await browserAt(1), baseUrl)],
  ['removalSites', checkRemovalSites],
  ['frameStep', async (browserAt, baseUrl) => checkFrameStep(await browserAt(1), baseUrl)],
  ['framePacing', async (browserAt, baseUrl) => checkFramePacing(await browserAt(1), baseUrl)],
]
