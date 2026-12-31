// shadow-travels — does the window's shadow go with it?
//
// The scene draws its drop shadow as a filled rectangle INSIDE the
// capture root, offset down-right with no blur, rather than as a
// `box-shadow` on the window. That is not a style preference. A
// box-shadow is painted outside the border box, which is outside
// everything drawElementImage captures — so a window wearing one would
// look identical at rest and then take off out of its own shadow,
// leaving a grey rectangle lying on the desk with nothing above it.
//
// The two spellings are one CSS line apart and identical in every
// screenshot of a window standing still, which is precisely why this
// exists: the difference is only ever visible in the air.
//
// WHERE it looks is the whole design: one strip beside the window, read
// against a bench control (shadowStrip.mjs says where, and why there).
//
// And it reads them EARLY, while t is still ~0, where the sheet stands
// exactly where the window stood: the strip is then the same pixels
// whether the DOM or the texture holds them, and the comparison is direct.
//
// ── and then it stops being the same texture ────────────────────────────
//
// "A shadow that is in the texture at t = 0 is in it for the rest of the
// flight, because it is the same texture" is what this file used to say,
// and it is no longer true. The shade is now faded per-fragment by how
// hard the funnel is squeezing the row it sits on (genieNodes.ts), so
// the held funnel leg (heldFunnel.mjs) is the other half of the claim:
// the shadow is whole where the sheet is still broad, and gone where the
// sheet has been squeezed past the width at which a drop offset can be a
// shadow at all. Both halves must hold IN THE SAME FRAME — that is what makes
// it a fade on compression rather than a fade on the clock, and a fade
// on the clock is the plausible wrong implementation this leg exists to
// reject.
//
// ── recording ───────────────────────────────────────────────────────────
//
// Both handoffs, the flight off the desk and the reveal back onto it, record
// through platformRecorder (BeginFrame control on Linux, a PNG screencast with
// a page clock strip on macOS), and an image counts only when its clock strip
// names the page frame it shows. A recording that skips a page frame across
// its drive is refused and made again, up to RECORD_ATTEMPTS times, and then
// the gate fails (recordPageFrames.mjs). A flight retry loads a fresh page; a
// reveal retry minimizes the sheet again first. The shadow strip starts below
// the page clock strip (CLOCK_CLEAR_Y).
//
// recordPageFrames.mjs owns the recordings and their coverage, shadowStrip.mjs
// the strip and how one image is read, flightHandoff.mjs the flight leg,
// reverseHandoff.mjs the reveal leg, heldFunnel.mjs the held funnel leg, and
// this file the scene they share.
//
//   npm run gate:genie-shadow  (on Linux, CHROME_HEADLESS_SHELL names chrome-headless-shell)
//   GENIE_SHADOW_FAULT=drop-flight-frame  records no image of one page frame of the flight, which must fail the gate
//   GENIE_SHADOW_FAULT=drop-reverse-frame  the same for the reverse handoff only, after the flight is judged
//   DUMP=1  writes worst-shadow.png and held-funnel.png to instruments/genie-drain/out
//   ROWS=1  prints every row of the held funnel's profile, not about eight
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createServer } from '../checkServer.mjs'
import { isHtmlInCanvasActive } from '../captureEngineNames.ts'
import { setChromeViewport } from '../chromeViewport.mjs'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { dockSheet, judgeFlight, recordFlight } from './flightHandoff.mjs'
import { heldFunnelProblems } from './heldFunnel.mjs'
import { reverseHandoffProblems, tilesReached } from './reverseHandoff.mjs'
import { slowFlightPatches } from './sourcePatches.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'
import { collectPageErrors } from '../pageErrors.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const dumpDir = process.env.DUMP ? path.join(repoRoot, 'instruments/genie-drain/out') : null
const fault = process.env.GENIE_SHADOW_FAULT
if (fault && fault !== 'drop-flight-frame' && fault !== 'drop-reverse-frame')
  throw new Error('GENIE_SHADOW_FAULT must be drop-flight-frame or drop-reverse-frame')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let server, browser, scene
const deadline = armHardDeadline(import.meta.url)

const problems = []
const recorder = platformRecorder()

/** A recorder page with the genie scene loaded and its windows standing, and the errors it reports. */
async function openScene(port) {
  const opened = await recorder.openPage(browser)
  const { page } = opened
  const errors = collectPageErrors(page)
  try {
    await setChromeViewport(page, { width: 1100, height: 800, deviceScaleFactor: 1 })
    await page.goto(`http://localhost:${port}/?scene=genie&framed`, { waitUntil: 'load' })
    await page.waitForFunction(
      () =>
        document.querySelector('.gen-sheet[data-win="scheda"] .gen-window') &&
        document.querySelector('.gen-page').dataset.geniePrewarm === 'ready' &&
        document.fonts.status === 'loaded',
      { timeout: 15_000 },
    )
    if (!await isHtmlInCanvasActive(page))
      throw new Error('The shadow check requires the enhanced renderer')
    return { opened, errors }
  } catch (error) {
    await opened.close()
    throw error
  }
}

try {
  browser = await recorder.launch([...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--disable-renderer-backgrounding'])
  server = await createServer({
    root: labRoot,
    logLevel: 'warn',
    server: { port: 0 },
    plugins: [sourcePatchPlugin('genie-shadow-slow-flight', slowFlightPatches)],
  })
  await server.listen()
  const port = server.config.server.port ?? server.httpServer.address().port

  const flight = await recordFlight(() => openScene(port), fault === 'drop-flight-frame')
  const { opened, errors, geometry: GEO } = flight
  scene = opened
  const { page } = opened
  const { problems: flightProblems, restStrip, tookOff } = judgeFlight(flight, dumpDir)
  problems.push(...flightProblems)

  // A page copy that never hid may have no sheet to catch, so the run ends here.
  if (!tookOff) throw new Error('The minimize never took off; the later legs need the window in the dock')
  await dockSheet(page)
  await tilesReached(page, ['scheda'], true)
  // Clear the desk first. A row of pixels is scanned in from the right
  // edge of the viewport, and with four windows standing the rightmost
  // thing on a row is very often a DIFFERENT window — the first version
  // of the held funnel leg read widths of 465px and 61px on adjacent rows
  // of what is supposed to be a smooth funnel, because it was sampling
  // three sheets and a dock and averaging them. With the others put away,
  // the only thing that is not bench is the sheet under measurement.
  const others = ['quadrato', 'cerchio', 'triangolo']
  for (const win of others) {
    await page.evaluate((w) => {
      document
        .querySelector(`.gen-sheet[data-win="${w}"] .gen-lamp[data-role="minimize"]`)
        .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }, win)
    await sleep(120)
  }
  await tilesReached(page, others, true)

  // ── the reverse handoff (reverseHandoff.mjs) ────────────────────────────
  problems.push(...await reverseHandoffProblems(opened, { errors, geometry: GEO, restStrip, dropFrame: fault === 'drop-reverse-frame' }))

  // ── the held funnel (heldFunnel.mjs) ────────────────────────────────────
  problems.push(...await heldFunnelProblems(opened, GEO.drop, dumpDir))
  problems.push(...errors)

  console.log(
    `\nshadow-travels: ${problems.length === 0 ? 'PASS — recorded handoff frames preserve the shadow; the held sheet fades it under compression' : 'FAIL'}`,
  )
  for (const p of problems) console.log(`  ${p}`)
  process.exitCode = problems.length === 0 ? 0 : 1
} finally {
  clearTimeout(deadline)
  // Closing the page first stops its BeginFrame pump, which would otherwise log the closed target.
  await scene?.close().catch(() => {})
  await browser?.close()
  await server?.close()
}
