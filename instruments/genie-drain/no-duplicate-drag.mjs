// no-duplicate-drag — can a restored window leave its last canvas image
// behind when the live DOM window moves?
//
// The overlay normally runs continuously only while a sheet or dock ring is
// active. The dangerous edge is the final restore frame: if the loop enters
// demand mode before it draws the scene without that Flight, the transparent
// canvas keeps its last full-window framebuffer. A later title-bar move then
// exposes two windows. State and DOM counts cannot see this; it is retained
// compositor output, so this gate records the real page.
//
// ── recording ───────────────────────────────────────────────────────────
//
// The restore and the drag record through platformRecorder (BeginFrame control
// on Linux, a PNG screencast with a page clock strip on macOS), and an image
// counts only when its clock strip names the page frame it shows. The images
// must show every page frame from the one before the restore to the one after
// the drag settles, or the recording is refused and made again on a fresh page,
// up to RECORD_ATTEMPTS times, and then the gate fails (recordPageFrames.mjs).
// The raw screencast this gate used before 2026-12-12 recorded whatever images
// Chrome sent, so a one-frame duplicate in a frame it skipped went unseen. The
// final frame judged is the first image showing the page frame after the drag
// settled, not the last image delivered. Both window rectangles start below the
// page clock strip (CLOCK_CLEAR_Y).
//
// recordPageFrames.mjs owns the recording and its coverage; this file owns the
// scene, the drive, the blue-pixel scorer and the verdict.
//
//   npm run gate:genie-duplicate  (on Linux, CHROME_HEADLESS_SHELL names chrome-headless-shell)
//   GENIE_DUPLICATE_FAULT=drop-frame  records no image of one page frame of the restore and drag, which must fail the gate
//   GENIE_DUPLICATE_FAULT=left-behind-copy  leaves a static copy of the restored window at its resting
//     rectangle when the restore lands, the image the defect leaves, which must fail the gate
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { isHtmlInCanvasActive } from '../captureEngineNames.ts'
import { setChromeViewport } from '../chromeViewport.mjs'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { recordPageFrames, recordWithRetries, requireClearOfClock } from '../recordPageFrames.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const SLOWCPU = Number(process.env.SLOWCPU ?? 6)
const DSF = Number(process.env.DSF ?? 2)
const MOVE_X = 400
const BLUE_FLOOR = 80
// Page frames recorded past the drive's last one, so the recording holds an
// image of that frame or a later one, which the page-frame span check needs
// (requirePageFrameSpan); the same count shadow-travels records.
const FRAMES_AFTER = 4
const FAULT = process.env.GENIE_DUPLICATE_FAULT
if (FAULT && FAULT !== 'drop-frame' && FAULT !== 'left-behind-copy')
  throw new Error('GENIE_DUPLICATE_FAULT must be drop-frame or left-behind-copy')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let server
let browser
let scene
const problems = []
const recorder = platformRecorder()
const deadline = setTimeout(() => {
  console.error('no-duplicate-drag: hard 120s deadline hit')
  process.exit(1)
}, 120_000)

// Runs in the page: serialized, so it reads no module scope. Counts the blue
// window pixels at the resting rectangle and at the moved one, in CSS px.
function createDuplicateScorer(_reference, { restRect, movedLeft }) {
  return {
    inspect(image, frame) {
      if (frame.pageFrame === null) return null
      const sx = image.width / innerWidth
      const sy = image.height / innerHeight
      const blue = (left) => {
        const pixels = image.ctx.getImageData(
          Math.round(left * sx),
          Math.round(restRect.top * sy),
          Math.round(restRect.width * sx),
          Math.round(restRect.height * sy),
        ).data
        let count = 0
        for (let i = 0; i < pixels.length; i += 4) {
          const r = pixels[i]
          const g = pixels[i + 1]
          const b = pixels[i + 2]
          if (b > 135 && b > r + 18 && b > g + 8) count++
        }
        return count
      }
      return { old: blue(restRect.left), moved: blue(movedLeft) }
    },
    summarize() {
      return null
    },
  }
}

const quadratoRect = (page) =>
  page.evaluate(() =>
    document.querySelector('.gen-slot[data-win="quadrato"] .gen-window').getBoundingClientRect().toJSON(),
  )

/** A recorder page with quadrato minimized alone on the desk, its resting rectangle, and the errors the page reports. */
async function openScene(port) {
  const opened = await recorder.openPage(browser)
  const { page } = opened
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  try {
    await setChromeViewport(page, { width: 1100, height: 800, deviceScaleFactor: DSF })
    await page.goto(`http://localhost:${port}/?scene=genie&framed`, { waitUntil: 'load' })
    await page.waitForFunction(
      () => document.querySelector('.gen-slot[data-win="quadrato"]') && document.fonts.status === 'loaded',
      { timeout: 15_000 },
    )
    await sleep(700)
    if (!await isHtmlInCanvasActive(page))
      throw new Error('The enhanced renderer must be active to test a released canvas image')
    const cdp = await page.createCDPSession()
    if (SLOWCPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOWCPU })
    await page.evaluate(() => {
      for (const slot of document.querySelectorAll('.gen-slot:not([data-win="quadrato"])'))
        slot.style.visibility = 'hidden'
    })
    const restRect = await quadratoRect(page)
    requireClearOfClock({ y: restRect.top }, 'the resting window')
    await page.evaluate(() =>
      document
        .querySelector('.gen-slot[data-win="quadrato"] .gen-lamp[data-role="minimize"]')
        .dispatchEvent(new MouseEvent('click', { bubbles: true })),
    )
    await page.waitForFunction(
      () => document.querySelector('.gen-tile[data-win="quadrato"]').dataset.filled === 'true',
      { timeout: 15_000 },
    )
    return { opened, errors, cdp, restRect }
  } catch (error) {
    await opened.close()
    throw error
  }
}

/** Restores quadrato from the dock and drags its title bar MOVE_X px right as soon as the page copy shows; returns where it ended. */
async function driveRestoreAndDrag(page) {
  await page.evaluate(() =>
    document
      .querySelector('.gen-tile[data-win="quadrato"]')
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  )
  await page.waitForFunction(
    () => document.querySelector('.gen-slot[data-win="quadrato"]').dataset.away !== 'true',
    { timeout: 15_000 },
  )
  if (FAULT === 'left-behind-copy') {
    await page.evaluate(() => {
      const slot = document.querySelector('.gen-slot[data-win="quadrato"]')
      const rect = slot.getBoundingClientRect()
      const copy = slot.cloneNode(true)
      copy.removeAttribute('data-win')
      Object.assign(copy.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, margin: '0', pointerEvents: 'none' })
      document.body.append(copy)
    })
  }
  const grip = await page.evaluate(() => {
    const bar = document
      .querySelector('.gen-slot[data-win="quadrato"] .gen-titlebar')
      .getBoundingClientRect()
    return { x: bar.right - 38, y: bar.top + bar.height / 2 }
  })
  await page.mouse.move(grip.x, grip.y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step++) {
    await page.mouse.move(grip.x + (MOVE_X * step) / 8, grip.y)
    await sleep(8)
  }
  await page.mouse.up()
  await sleep(500)
  return quadratoRect(page)
}

/** Loads the scene on a fresh page and records the restore and drag; the page stays open for the reacquisition check. */
async function recordRestoreAndDrag(port) {
  const { opened, errors, cdp, restRect } = await openScene(port)
  try {
    const recording = await recordPageFrames(opened, {
      framesAfter: FRAMES_AFTER,
      dropMiddlePageFrame: FAULT === 'drop-frame',
      pageErrors: errors,
      drive: () => driveRestoreAndDrag(opened.page),
      scorerFor: (movedRect) => {
        requireClearOfClock({ y: movedRect.top }, 'the moved window')
        return { context: { restRect, movedLeft: movedRect.left }, createScorer: createDuplicateScorer }
      },
    })
    return { opened, errors, cdp, recording }
  } catch (error) {
    await opened.close()
    throw error
  }
}

try {
  browser = await recorder.launch([
    ...WEBGPU_CHROME_ARGS,
    '--enable-features=CanvasDrawElement',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    ...(process.env.CI ? ['--no-sandbox'] : []),
  ])
  server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
  await server.listen()
  const port = server.config.server.port ?? server.httpServer.address().port

  const { value: restored, refusals } = await recordWithRetries('no-duplicate-drag', () => recordRestoreAndDrag(port))
  const { opened, errors, cdp, recording } = restored
  scene = opened
  const { page } = opened
  const scores = recording.rows.map((row) => row.value)
  if (scores.some((score) => !score || !Number.isFinite(score.old) || !Number.isFinite(score.moved)))
    throw new Error('A recorded image in the covered span has no blue-pixel reading')
  const movedFrames = scores.filter((score) => score.moved >= BLUE_FLOOR)
  const duplicateFrames = movedFrames.filter((score) => score.old >= BLUE_FLOOR)
  const finalScore = scores.at(-1) ?? { old: 0, moved: 0 }

  console.log(`\n  released framebuffer · dSF ${DSF} · cpu /${SLOWCPU || 1} · ${recorder.name} recorder`)
  console.log(
    `    page frames ${recording.startFrame} to ${recording.endFrame}, ${scores.length} images judged, ${refusals} refused recordings`,
  )
  console.log(`    frames with moved window     ${movedFrames.length}`)
  console.log(`    frames with both copies      ${duplicateFrames.length}`)
  console.log(`    final blue pixels            old ${finalScore.old}, moved ${finalScore.moved}`)

  if (!movedFrames.length) problems.push('the moved DOM window was never visible in the recording')
  if (duplicateFrames.length)
    problems.push(`${duplicateFrames.length} recorded page frame(s) showed both window copies`)
  if (finalScore.old >= BLUE_FLOOR)
    problems.push('the released canvas copy of the window remained in the final recorded frame')
  if (finalScore.moved < BLUE_FLOOR)
    problems.push('the moved native window was missing from the final recorded frame')

  // A second transfer can begin before r3f has processed the first Flight's
  // unmount. Its key and callbacks must carry the transfer lifetime, not only
  // the window name, or the new component inherits `landed=true` and stalls.
  await page.reload({ waitUntil: 'load' })
  if (SLOWCPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOWCPU })
  await page.waitForFunction(
    () => document.querySelector('.gen-slot[data-win="quadrato"]') && document.fonts.status === 'loaded',
    { timeout: 15_000 },
  )
  await sleep(500)
  await page.evaluate(() =>
    document
      .querySelector('.gen-slot[data-win="quadrato"] .gen-lamp[data-role="minimize"]')
      .dispatchEvent(new MouseEvent('click', { bubbles: true })),
  )
  await page.waitForFunction(
    () => document.querySelector('.gen-tile[data-win="quadrato"]').dataset.filled === 'true',
    { timeout: 15_000 },
  )
  await page.evaluate(() => {
    const slot = document.querySelector('.gen-slot[data-win="quadrato"]')
    // Retained HTML keeps inert visual snapshots with the same CSS classes.
    // Only the original live sheets participate in the identity contract.
    window.__duplicateLiveSheets = [...document.querySelectorAll('.gen-sheet')]
      .filter(sheet => !sheet.closest('[data-munari-snapshot]'))
    const observer = new MutationObserver(() => {
      if (slot.dataset.away === 'true') return
      document
        .querySelector('.gen-slot[data-win="quadrato"] .gen-lamp[data-role="minimize"]')
        .dispatchEvent(new MouseEvent('click', { bubbles: true }))
      window.__duplicateReacquired = true
      observer.disconnect()
    })
    observer.observe(slot, { attributes: true, attributeFilter: ['data-away'] })
    document
      .querySelector('.gen-tile[data-win="quadrato"]')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await page.waitForFunction(() => window.__duplicateReacquired, { timeout: 15_000 })
  let reacquired = true
  try {
    await page.waitForFunction(
      () =>
        document.querySelector('.gen-tile[data-win="quadrato"]').dataset.filled === 'true' &&
        [...document.querySelectorAll('.gen-sheet')]
          .filter(sheet => !sheet.closest('[data-munari-snapshot]')).length === 4 &&
        window.__duplicateLiveSheets.length === 4 &&
        window.__duplicateLiveSheets.every(sheet => sheet.isConnected),
      { timeout: 15_000 },
    )
  } catch {
    reacquired = false
    const observed = await page.evaluate(() => ({
      filled: document.querySelector('.gen-tile[data-win="quadrato"]')?.dataset.filled,
      sheets: [...document.querySelectorAll('.gen-sheet')].map(sheet => ({
        window: sheet.dataset.win,
        snapshot: Boolean(sheet.closest('[data-munari-snapshot]')),
      })),
      originalsConnected: window.__duplicateLiveSheets.every(sheet => sheet.isConnected),
    }))
    problems.push(`immediate reacquisition did not settle with four retained live windows: ${JSON.stringify(observed)}`)
  }
  console.log(`    immediate reacquisition      ${reacquired ? 'landed' : 'stalled'}`)

  if (errors.length) problems.push(...errors.map((error) => `page error: ${error}`))
} catch (error) {
  problems.push(error instanceof Error ? error.stack ?? error.message : String(error))
} finally {
  clearTimeout(deadline)
  // Closing the page first stops its BeginFrame pump, which would otherwise log the closed target.
  await scene?.close().catch(() => {})
  await browser?.close()
  await server?.close()
}

if (problems.length) {
  console.error('\nno-duplicate-drag: FAIL')
  for (const problem of problems) console.error(`  ${problem}`)
  process.exit(1)
}

console.log('\nno-duplicate-drag: PASS')
