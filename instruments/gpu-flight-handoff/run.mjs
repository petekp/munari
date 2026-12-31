// CDP screencast gate for lab Flight — checks both native `html-in-canvas` and
// `snapdom` across liftoff, landing, retained input/focus, idle resource release,
// and crumple wad shadow contraction.
//
// A liftoff and landing cycle whose recording the scorer refuses as missing
// evidence runs again on a fresh page, up to RECORD_ATTEMPTS times
// (recordPageFrames.mjs, recordAttempts.ts); flightCycle.mjs records the cycle
// and names the faults that check this.

import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { recordWithRetries } from '../recordPageFrames.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { recordCycle } from './flightCycle.mjs'
import { verifyCrumpleShadow } from './flightHandoffScore.ts'
import { findChrome, launchPixelChrome } from '../findChrome.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')

const chromePath = findChrome()

assert.ok(chromePath, 'Chrome executable is required (set CHROME_PATH)')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function runMode(browser, baseUrl, mode, query, deviceScaleFactor) {
  let attempt = 0
  const { value: cycle, refusals } = await recordWithRetries(`gpu-flight-handoff ${mode} @${deviceScaleFactor}x`, () => recordCycle(browser, baseUrl, mode, query, ++attempt, deviceScaleFactor))
  const { page, errors, geom, baseCardLuma, baseShadowLuma, benchLuma, sampleClipLuma, liftVerdict, landVerdict, postLand } = cycle

  // Pin exact z=0 GL swap parity directly (excluding post-swap Flight physics tilt).
  await page.mouse.move(geom.cx, geom.cy)
  await page.mouse.down()
  await page.waitForFunction(
    () => {
      const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
      return Boolean(slot) && getComputedStyle(slot).visibility === 'hidden'
    },
    { timeout: 10_000 },
  )
  const pinnedZ0 = await page.evaluate(({ homeX, homeY }) => {
    const f = window.__flight?.flight?.current
    if (!f) return false
    f.mode = 'float'
    f.anchor.set(homeX, homeY, 0)
    f.plate.p.set(homeX, homeY, 0)
    f.plate.v.set(0, 0, 0)
    f.plate.w.set(0, 0, 0)
    f.plate.q.set(0, 0, 0, 1)
    f.hold.set(0, 0, 0)
    f.handVel.set(0, 0, 0)
    f.prevTarget.set(homeX, homeY, 0)
    return true
  }, { homeX: geom.homeX, homeY: geom.homeY })
  assert.equal(pinnedZ0, true, `${mode}: window.__flight.flight.current missing during z=0 parity check`)
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await sleep(120)
  const glShadowZ0Luma = await sampleClipLuma(geom.shadowRect)
  const glCardZ0Luma = await sampleClipLuma(geom.cardRect)
  const z0ShadowDelta = Math.abs(glShadowZ0Luma - baseShadowLuma)
  assert.ok(
    z0ShadowDelta <= 4,
    `${mode} z=0 GL shadow parity mismatch: delta ${z0ShadowDelta.toFixed(1)} (${glShadowZ0Luma.toFixed(1)} vs ${baseShadowLuma.toFixed(1)})`,
  )
  assert.ok(
    baseCardLuma - glCardZ0Luma <= 4,
    `${mode} z=0 GL card luma mismatch: ${glCardZ0Luma.toFixed(1)} vs ${baseCardLuma.toFixed(1)}`,
  )
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForFunction(
    () => {
      const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
      return (
        Boolean(slot) &&
        getComputedStyle(slot).visibility === 'visible' &&
        (window.__munari?.gpuStats?.('flight')?.workClaims ?? 1) === 0
      )
    },
    { timeout: 10_000 },
  )

  // Test card crumple shadow contraction around the X corner & :active visual continuity across Page -> Capture.
  await page.mouse.move(geom.delX, geom.delY)
  await page.mouse.down()
  await page.waitForFunction(
    () => {
      const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
      return Boolean(slot) && getComputedStyle(slot).visibility === 'hidden'
    },
    { timeout: 10_000 },
  )
  const activeCarried = await page.evaluate(() =>
    Boolean(document.querySelector('.ui-root .l14-del')?.hasAttribute('data-active')),
  )
  assert.equal(activeCarried, true, `${mode}: delete button lost data-active visual state across page->capture lift`)
  // The crush clock stops at the formed wad, CRUMPLE_CRUSH_T (0.62 s, flightCrumpleLaw.ts).
  await page.waitForFunction(() => (window.__flight?.flight?.current?.crumpleT ?? 0) >= 0.62, { timeout: 10_000 })
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const vacatedLeftLuma = await sampleClipLuma({
    x: geom.cr.left + 12,
    y: geom.cr.top + 36,
    w: 70,
    h: 90,
  })
  const wadUnderLuma = await sampleClipLuma({
    x: geom.delX - 55,
    y: geom.cr.top + geom.cr.height * 0.45,
    w: 70,
    h: 70,
  })
  await page.mouse.up()
  await sleep(400)

  const crumpleVerdict = verifyCrumpleShadow(vacatedLeftLuma, wadUnderLuma, benchLuma)
  assert.ok(crumpleVerdict.ok, `${mode} crumple shadow failed: ${crumpleVerdict.reason}`)
  assert.deepEqual(errors, [], `${mode} console/page errors: ${errors.join('; ')}`)
  await page.close()
  return {
    mode,
    refusals,
    liftFrames: cycle.liftFrames,
    landFrames: cycle.landFrames,
    z0ShadowDelta: Number(z0ShadowDelta.toFixed(2)),
    liftSwapStep: liftVerdict.swapStep,
    maxLiftShadowDelta: liftVerdict.maxShadowDelta,
    maxLiftBlankDrop: liftVerdict.maxBlankDrop,
    landSwapStep: landVerdict.swapStep,
    maxLandPostSwapShadowDelta: landVerdict.maxPostSwapShadowDelta,
    maxLandBlankDrop: landVerdict.maxBlankDrop,
    crumpleVerdict,
    postLand,
  }
}

const server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
await server.listen()
const port = server.config.server.port ?? server.httpServer.address().port
const baseUrl = `http://localhost:${port}`
try {
  for (const deviceScaleFactor of [1, 2]) {
    const browser = await launchPixelChrome(deviceScaleFactor, {
      executablePath: chromePath,
      headless: 'new',
      args: [...WEBGPU_CHROME_ARGS, '--window-size=1280,900'],
    })
    try {
      const native = await runMode(browser, baseUrl, 'native', '', deviceScaleFactor)
      const snapdom = await runMode(browser, baseUrl, 'snapdom', '&capture=snapdom', deviceScaleFactor)
      console.log(JSON.stringify({ gate: 'gpu-flight-handoff', deviceScaleFactor, native, snapdom }, null, 2))
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
