// Plume flow gate — typed text becomes visible smoke, the smoke ends, and
// Restore replays the same ink, on whichever renderer backend runs it.
//
// CI runs this on WebGPU and on three's WebGL 2 backend. The full gate
// (run.mjs) asserts pixel shapes, timing and layout with thresholds measured
// on the M2's GPU; on GitHub's SwiftShader runners, measured 2026-12-16, it
// ran 2–3 times slower, and its clauses that depend on typing speed and fixed
// waits failed there. This entry keeps only the clauses that hold at any
// runner speed: flights that stay up for their lifetime, a cloud drawn at
// three pinned ages, no pixels once the lifetime ends, an empty pool and a
// stopped clock after it, and a full replay into the same pool. It reads the
// particle framebuffer, not the composited page.
// Ownership: session.mjs owns Chrome, Vite and the page; cloudProbe.mjs
// reads the pool; this file owns the assertions.
import { plumeTuning } from '../../apps/lab/src/scenes/plume/plumeTuning.ts'
import { installReader } from './canvasReader.mjs'
import { holdFlights, letGoFlights, readCloud, requireFlightsLive, requireStoppedCloud, sampleFlight, waitForCloud,
  waitForReplay } from './cloudProbe.mjs'
import { act } from './panelDriver.mjs'
import { capable, chromePath, enterText, errors, labUrl, launch, openPage, requireBackend, restoreSelector, skip,
  startLab, text, waitForGone } from './session.mjs'

let browser
let server

function requireThat(condition, message) {
  if (!condition) throw new Error(message)
}

async function run() {
  if (!chromePath) return skip('plume flow', 'no Chrome executable found (set CHROME_PATH)')
  browser = await launch(process.env.HEADED !== '1')
  if (!await capable(browser)) return skip('plume flow', `Chrome at ${chromePath} has no HTML-in-canvas`)
  server = await startLab()
  const page = await openPage(browser, labUrl(server))
  await page.waitForSelector('.plume-page:not([data-degraded])')
  await waitForCloud(page)
  await requireBackend(page)
  await installReader(page)

  await enterText(page, text)
  await waitForCloud(page)
  const before = await readCloud(page)
  await requireFlightsLive(page)
  const frames = []
  await holdFlights(page)
  try {
    for (const age of [0.5, 2, 4]) frames.push(await sampleFlight(page, age, `flight-${age}s`))
  } finally {
    await letGoFlights(page)
  }
  requireThat(frames.every((frame) => frame.visible > 150 && frame.width > 80 && frame.height > 35),
    `the live ink did not become a visible cloud: ${JSON.stringify(frames)}`)
  requireThat(frames.every((frame) => frame.alphaViolations === 0),
    `particle tint broke premultiplied alpha: ${JSON.stringify(frames)}`)

  await waitForGone(page)
  const gone = await sampleFlight(page, plumeTuning.durationMs / 1000, 'gone')
  requireThat(gone.totalAlpha === 0, `finished ink left canvas pixels: ${JSON.stringify(gone)}`)
  await requireStoppedCloud(page, 'gone')

  await act(page, restoreSelector)
  await waitForReplay(page, before.last, 15_000)
  const replay = await readCloud(page)
  requireThat(replay.geometry === before.geometry && replay.count === before.count,
    `Restore did not refill the same pool with the same ink: ${JSON.stringify({ before, replay })}`)
  const replayFrame = await sampleFlight(page, 0.5, 'replay')
  // A replay of part of the text draws a fraction of the first flight's
  // pixels: 2026-12-16 CI runs drew 1.05–1.11 times as many.
  requireThat(replayFrame.visible > frames[0].visible * 0.75 && replayFrame.width > 80 && replayFrame.height > 35 &&
    replayFrame.alphaViolations === 0,
  `Restore did not replay all the ink as a valid cloud: ${JSON.stringify({ replay: replayFrame, first: frames[0] })}`)
  requireThat(errors.length === 0, `browser errors: ${errors.join('\n')}`)
  console.log(`plume flow PASSED: ${frames.map((frame) => `${frame.age.toFixed(2)}s ${frame.visible}px`).join(', ')}; ` +
    `nothing left at ${gone.age.toFixed(2)}s; replay ${replayFrame.visible}px in the same pool`)
}

let deadline
try {
  await Promise.race([
    run(),
    new Promise((_, reject) => {
      // 2026-12-16: 33–50 s per backend on CI's SwiftShader runners, before
      // the lifetime check added about 5 s.
      deadline = setTimeout(() => reject(new Error('hard 120s deadline hit')), 120_000)
    }),
  ])
} catch (error) {
  console.error(`plume flow FAILED: ${error.stack ?? error.message}`)
  process.exitCode = 1
} finally {
  clearTimeout(deadline)
  await Promise.allSettled([browser?.close(), server?.close()])
}
