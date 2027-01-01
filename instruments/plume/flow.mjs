// Plume flow gate — typed text becomes visible smoke, the smoke ends and
// the field empties, and Restore replays the same ink, on whichever renderer backend runs it.
//
// CI runs this on WebGPU and on three's WebGL 2 backend. The full gate
// (run.mjs) asserts pixel shapes, timing and layout with thresholds measured
// on the M2's GPU; on GitHub's SwiftShader runners, measured 2026-12-16, it
// ran 2–3 times slower, and its clauses that depend on typing speed and fixed
// waits failed there. This entry keeps only the clauses that hold at any
// runner speed: flights that leave on the first frame past their lifetime, a
// cloud drawn at three pinned ages, no pixels once the lifetime ends, an
// empty pool and a stopped clock after it, and a full replay into the same
// pool that ends the same way. These read the particle framebuffer, not the
// composited page. swapCheck.mjs reads the page: a letter and the grains that
// replace it must be the same picture, with each way to copy the letters.
// Ownership: session.mjs owns Chrome, Vite and the page; cloudProbe.mjs
// reads the pool; this file owns the assertions.
import { plumeTuning } from '../../apps/lab/src/scenes/plume/plumeTuning.ts'
import { installReader } from './canvasReader.mjs'
import { readCloud, requireStoppedCloud, sampleAlignedFlight, sampleFlight, waitForCloud } from './cloudProbe.mjs'
import { restoreWatched, whileHeld } from './flightHold.mjs'
import { capable, chromePath, enterText, errors, inputSelector, labUrl, launch, openPage, requireBackend, requireThat,
  restoreSelector, skip, startLab, text, waitForEmptied, watchEmptied } from './session.mjs'
import { verifySwap } from './swapCheck.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'

// On the M2 (2026-12-16) the replay drew 0.999 to 1.001 of the first flight
// in 21 runs on WebGPU, WebGL 2 and SwiftShader, up to CPU throttle 4. A
// Restore that copies no ink for words that already flew drew 0.39.
const REPLAY_FLOOR = 0.95
let browser
let snapdomBrowser
let server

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

  // Held from before the first key, so every typed word is still in the pool
  // when it is read, however slowly the runner sends the words. The emptying
  // watch starts inside the hold, since the page can empty in the first
  // frame after the hold ends.
  const { before, frames, aligned } = await whileHeld(page, async () => {
    await enterText(page, text)
    await waitForCloud(page)
    const before = await readCloud(page)
    const samples = []
    for (const age of [0.5, 2, 4]) samples.push(await sampleFlight(page, age, `flight-${age}s`))
    const aligned = await sampleAlignedFlight(page, 0.5, 'flight-aligned-0.5s')
    await watchEmptied(page)
    return { before, frames: samples, aligned }
  })
  const drawn = [...frames, aligned]
  requireThat(drawn.every((frame) => frame.visible > 150 && frame.width > 80 && frame.height > 35),
    `the live ink did not become a visible cloud: ${JSON.stringify(drawn)}`)
  requireThat(drawn.every((frame) => frame.alphaViolations === 0),
    `particle tint broke premultiplied alpha: ${JSON.stringify(drawn)}`)

  await waitForEmptied(page)
  const gone = await sampleFlight(page, plumeTuning.durationMs / 1000, 'gone')
  requireThat(gone.totalAlpha === 0, `finished ink left canvas pixels: ${JSON.stringify(gone)}`)
  await requireStoppedCloud(page, 'gone')

  const { replay, replayFrame } = await restoreWatched(page, restoreSelector, async () => {
    await page.waitForFunction(({ selector, value }) => document.querySelector(selector)?.value === value,
      { timeout: 3000 }, { selector: inputSelector, value: text }).catch(() => {
      throw new Error('Restore replayed smoke but did not bring the text back into the field')
    })
    const sampled = { replay: await readCloud(page), replayFrame: await sampleFlight(page, 0.5, 'replay') }
    await watchEmptied(page)
    return sampled
  })
  requireThat(replay.geometry === before.geometry && replay.count === before.count,
    `Restore did not refill the same pool with the same ink: ${JSON.stringify({ before, replay })}`)
  // The replay leaves all at once, so it is compared with the first flight
  // drawn with every grain at the latest word's clock.
  const replayRatio = replayFrame.visible / aligned.visible
  requireThat(replayRatio > REPLAY_FLOOR && replayFrame.width > 80 && replayFrame.height > 35 &&
    replayFrame.alphaViolations === 0,
  `Restore did not replay all the ink as a valid cloud: ${JSON.stringify({ replay: replayFrame, first: aligned })}`)
  await requireStoppedCloud(page, 'replay')
  // Restore leaves focus on the panel, so the replayed text must empty
  // without the field's focus, and the new field must not take it.
  await waitForEmptied(page)
  requireThat(await page.evaluate(() => !document.activeElement?.matches('textarea.plume-input')),
    'the emptying after Restore took focus from the panel')
  await page.close()
  const nativeSwap = await verifySwap(browser, labUrl(server), openPage)
  snapdomBrowser = await launch(process.env.HEADED !== '1', false)
  requireThat(!await capable(snapdomBrowser), 'the swap check with snapDOM needs a Chrome without HTML-in-canvas')
  const snapdomSwap = await verifySwap(snapdomBrowser, labUrl(server), openPage)
  requireThat(errors.length === 0, `browser errors: ${errors.join('\n')}`)
  console.log(`plume flow PASSED: ${frames.map((frame) => `${frame.age.toFixed(2)}s ${frame.visible}px`).join(', ')}; ` +
    `nothing left at ${gone.age.toFixed(2)}s; replay ${replayFrame.visible}px in the same pool, ` +
    `${replayRatio.toFixed(3)} of the first flight at one clock; ` +
    `with HTML-in-canvas ${nativeSwap}; with snapDOM ${snapdomSwap}`)
}

const deadline = armHardDeadline(import.meta.url, () => {
  browser?.process()?.kill('SIGKILL')
  snapdomBrowser?.process()?.kill('SIGKILL')
})
try {
  await run()
} catch (error) {
  console.error(`plume flow FAILED: ${error.stack ?? error.message}`)
  process.exitCode = 1
} finally {
  clearTimeout(deadline)
  await Promise.allSettled([browser?.close(), snapdomBrowser?.close()])
  await server?.close()
}
