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
import { checkScaledAncestor } from './scaledAncestorCheck.mjs'
import { checkSurfaceUnmount } from './surfaceUnmountCheck.mjs'
import { checkFrameStep, frameStepFixturePlugin } from './frameStepCheck.mjs'
import { checkTouchRelease, touchReleaseFixturePlugin } from './touchReleaseCheck.mjs'

export const fixturePlugins = [canvasMoveFixturePlugin, canvasUnmountFixturePlugin, captureFidelityFixturePlugin, elementSurfaceFixturePlugin, frameStepFixturePlugin, touchReleaseFixturePlugin]

export async function checkFixtures(browser, baseUrl, dpr) {
  const canvasUnmount = await checkCanvasUnmount(browser, baseUrl, dpr)
  const surfaceUnmount = await checkSurfaceUnmount(browser, baseUrl, dpr)
  const captureFidelity = { ...(await checkCaptureFidelity(browser, baseUrl)), ...(await checkHandoffRing(baseUrl)) }
  const elementSurface = await checkElementSurface(browser, baseUrl)
  const elementSurfaceTracking = await checkElementSurfaceTracking(browser, baseUrl)
  const deviceScale = await checkDeviceScale(browser, baseUrl)
  const scaledAncestor = await checkScaledAncestor(browser, baseUrl)
  const touchRelease = await checkTouchRelease(browser, baseUrl)
  const canvasMove = await checkCanvasMove(browser, baseUrl)
  const frameStep = await checkFrameStep(browser, baseUrl)
  const framePacing = await checkFramePacing(browser, baseUrl)
  return { canvasUnmount, surfaceUnmount, captureFidelity, elementSurface, elementSurfaceTracking, deviceScale, scaledAncestor, touchRelease, canvasMove, frameStep, framePacing }
}
