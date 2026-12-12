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
// reveal retry minimizes the sheet again first. Each image is placed by the
// page time of its frame (the clock's timeOf) against the click's page time,
// never by a screencast timestamp: hosted Linux image timestamps ran 80+ ms
// ahead of their page frames (2026-12-01). The shadow strip starts below the
// page clock strip (CLOCK_CLEAR_Y).
//
// recordPageFrames.mjs owns the recordings and their coverage, shadowStrip.mjs
// the strip and how one image is read, reverseHandoff.mjs the reveal leg,
// heldFunnel.mjs the held funnel leg, and this file the scene, the flight and
// its verdict.
//
//   npm run gate:genie-shadow  (on Linux, CHROME_HEADLESS_SHELL names chrome-headless-shell)
//   GENIE_SHADOW_FAULT=drop-flight-frame  records no image of one page frame of the flight, which must fail the gate
//   GENIE_SHADOW_FAULT=drop-reverse-frame  the same for the reverse handoff only, after the flight is judged
//   DUMP=1  writes worst-shadow.png and held-funnel.png to instruments/genie-drain/out
//   ROWS=1  prints every row of the held funnel's profile, not about eight
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'
import { isHtmlInCanvasActive } from '../captureEngineNames.ts'
import { setChromeViewport } from '../chromeViewport.mjs'
import { platformRecorder } from '../handoff-fidelity/recorders.mjs'
import { recordPageFrames, recordWithRetries, requireClearOfClock } from '../recordPageFrames.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { heldFunnelProblems } from './heldFunnel.mjs'
import { pageCopyHideMs, watchPageCopyHide } from './pageCopyHide.mjs'
import { reverseHandoffProblems } from './reverseHandoff.mjs'
import { createStripScorer, measureShadowStrip, TRANSFER_LUMA_TOLERANCE } from './shadowStrip.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const dumpDir = process.env.DUMP ? path.join(repoRoot, 'instruments/genie-drain/out') : null
const fault = process.env.GENIE_SHADOW_FAULT
if (fault && fault !== 'drop-flight-frame' && fault !== 'drop-reverse-frame')
  throw new Error('GENIE_SHADOW_FAULT must be drop-flight-frame or drop-reverse-frame')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// The airborne window is judged for TO - FROM ms from FROM after the click,
// or from the page copy's hide if later (pageCopyHide.mjs). At +650ms of the
// 6x flight, easeInCubic has spent under 2% of the journey.
const FROM = 200
const TO = 650
const SWAP_DEADLINE = 1000
// The first transfer frames are a separate concern from whether the shadow
// travels. The old presenter and the renderer can briefly occupy the same
// pixels while the handoff happens; an opaque window hides that overlap, but two
// translucent shadows compound into a dark flash. Read that boundary too.
// The strip must stay nearer the shadow than the bench for every frame
// in that stretch. Halfway is the only non-arbitrary line between two
// measured grounds, and a strip that lost its shadow does not land near
// it — it lands on the bench exactly.
const MIDPOINT = 0.5
// Recorded before the click. The resting luma is the median of these frames,
// about 18 at 60 Hz, so no single frame sets it.
const REST_MS = 300
// Page frames recorded past the drive's last one, so the recording holds an
// image of that frame or a later one, which the page-frame span check needs
// (requirePageFrameSpan); the same count gpu-pad-transitions and
// resize-sharpness record.
const FRAMES_AFTER = 4

let server, browser, scene
const deadline = setTimeout(() => {
  console.error('shadow-travels: hard 150s deadline hit')
  process.exit(1)
}, 150_000)

const problems = []
const recorder = platformRecorder()

/** A recorder page with the genie scene loaded and its windows standing, and the errors it reports. */
async function openScene(port) {
  const opened = await recorder.openPage(browser)
  const { page } = opened
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) {
      errors.push(message.text())
    }
  })
  try {
    await setChromeViewport(page, { width: 1100, height: 800, deviceScaleFactor: 1 })
    await page.goto(`http://localhost:${port}/?scene=genie&framed`, { waitUntil: 'load' })
    await page.waitForFunction(
      () =>
        document.querySelector('.gen-sheet[data-win="scheda"] .gen-window') &&
        document.fonts.status === 'loaded',
      { timeout: 15_000 },
    )
    await sleep(1500)
    if (!await isHtmlInCanvasActive(page))
      throw new Error('The shadow check requires the enhanced renderer')
    return { opened, errors }
  } catch (error) {
    await opened.close()
    throw error
  }
}

// ── the flight ──────────────────────────────────────────────────────────

/** Rests, shift-clicks scheda's minimize lamp, and waits out the judged stretch; returns it in page ms from the click. */
async function driveFlight(page) {
  await sleep(REST_MS)
  await watchPageCopyHide(page, 'scheda')
  await page.evaluate(() => {
    window.__shadowPressedAt = null
    document.querySelector('.gen-sheet[data-win="scheda"] .gen-lamp[data-role="minimize"]').addEventListener('click',()=>{
      window.__shadowPressedAt = performance.now()
    },{once:true})
  })

  // Shift-click: the 6x slow flight, so the stretch judged below is a
  // long way from the landing and the sheet in it is still square.
  const lamp = await page.evaluate(() => {
    const b = document
      .querySelector('.gen-sheet[data-win="scheda"] .gen-lamp[data-role="minimize"]')
      .getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
  })
  await page.keyboard.down('Shift')
  await page.mouse.click(lamp.x, lamp.y)
  await page.keyboard.up('Shift')
  const pressedAt = await page.evaluate(() => window.__shadowPressedAt)
  if (!Number.isFinite(pressedAt)) throw new Error('The minimize click was not observed')

  // Fails a scene that never took off: a page copy still on the desk makes
  // the strip the DOM's shadow.
  const swapMs = await pageCopyHideMs(page, pressedAt, SWAP_DEADLINE)
  const judgedFrom = Math.max(FROM, swapMs)
  const judgedTo = judgedFrom + (TO - FROM)
  if (swapMs < SWAP_DEADLINE)
    await page.waitForFunction((until) => performance.now() >= until, { timeout: 10_000 }, pressedAt + judgedTo + 200)
  return { pressedAt, swapMs, judgedFrom, judgedTo }
}

/** Loads the scene on a fresh page and records the flight; the page stays open for the later legs. */
async function recordFlight(port) {
  const { opened, errors } = await openScene(port)
  try {
    const geometry = await measureShadowStrip(opened.page)
    console.log(
      `  drop ${geometry.drop}px   strip x ${geometry.strip.x0}..${geometry.strip.x1}   control x ${geometry.control.x0}..${geometry.control.x1}   y ${geometry.strip.y0}..${geometry.strip.y1}`,
    )
    if (!(geometry.drop > 0 && geometry.strip.y1 > geometry.strip.y0)) throw new Error('The shadow strip has no measurable area')
    requireClearOfClock({ y: geometry.strip.y0 }, 'the shadow strip')
    const recording = await recordPageFrames(opened, {
      framesAfter: FRAMES_AFTER,
      dropMiddlePageFrame: fault === 'drop-flight-frame',
      pageErrors: errors,
      drive: () => driveFlight(opened.page),
      scorerFor: () => ({ context: { strip: geometry.strip, control: geometry.control }, createScorer: createStripScorer }),
    })
    return { opened, errors, geometry, recording }
  } catch (error) {
    await opened.close()
    throw error
  }
}

try {
  browser = await recorder.launch([...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--disable-renderer-backgrounding', ...(process.env.CI ? ['--no-sandbox'] : [])])
  server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
  await server.listen()
  const port = server.config.server.port ?? server.httpServer.address().port

  const { value: flight, refusals: flightRefusals } = await recordWithRetries('shadow-travels flight', () => recordFlight(port))
  const { opened, errors, geometry: GEO, recording } = flight
  scene = opened
  const { page } = opened
  for (const c of GEO.clear) problems.push(c)
  const { pressedAt, swapMs, judgedFrom, judgedTo } = recording.driven
  console.log(`  flight: page frames ${recording.startFrame} to ${recording.endFrame}, ${flightRefusals} refused recordings`)
  if (swapMs >= SWAP_DEADLINE)
    problems.push(
      `the page copy was still visible ${SWAP_DEADLINE}ms in — the strip was reading the DOM's own shadow`,
    )

  const read = recording.rows.map((row) => ({ index: row.index, ...row.value }))
  if (!read.length || read.some(row=>!Number.isFinite(row.strip)||!Number.isFinite(row.control)||!Number.isFinite(row.time)))
    throw new Error('The shadow recording has missing or invalid pixels or page times')

  const rest = []
  const boundary = []
  const watched = []
  for (const row of read) {
    const ms = row.time - pressedAt
    if (ms < 0) rest.push(row)
    else if (ms < judgedFrom) boundary.push({ ms: Math.round(ms), ...row })
    else if (ms <= judgedTo) watched.push({ ms: Math.round(ms), ...row })
  }
  const med = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1] ?? 0
  const restStrip = med(rest.map((r) => r.strip))
  if (!rest.length) throw new Error('No native shadow frame preceded the minimize click')
  const restControl = med(rest.map((r) => r.control))
  const line = restStrip + (restControl - restStrip) * MIDPOINT
  const darkestBoundary = boundary.reduce(
    (a, b) => (b.strip < a.strip ? b : a),
    { ms: -1, strip: Number.POSITIVE_INFINITY },
  )
  const palestBoundary = boundary.reduce(
    (a, b) => (b.strip > a.strip ? b : a),
    { ms: -1, strip: Number.NEGATIVE_INFINITY },
  )
  const worst = watched.reduce((a, b) => (b.strip > a.strip ? b : a), { ms: -1, strip: -1 })

  console.log(`  at rest: shadow ${restStrip.toFixed(0)} luma, bench ${restControl.toFixed(0)} luma`)
  console.log(
    `  transfer shadow range        ${darkestBoundary.strip.toFixed(0)}..${palestBoundary.strip.toFixed(0)} luma`,
  )
  console.log(`  frames judged                ${watched.length}`)
  console.log(
    `  palest the strip ever got    ${worst.strip.toFixed(0)} luma at +${worst.ms}ms (line at ${line.toFixed(0)})`,
  )

  if (dumpDir) {
    const at = recording.capture.frames.find((f) => f.index === worst.index)
    mkdirSync(dumpDir, { recursive: true })
    if (at) writeFileSync(path.join(dumpDir, 'worst-shadow.png'), Buffer.from(at.data, 'base64'))
  }

  // The shade is 0.15 over the bench, which is ~29 luma of separation:
  // 187 against 216 at rest in lossless recordings (m2, 2026-12-11). The
  // midpoint test below only needs the two grounds far enough apart that
  // the strip cannot drift across half the gap, ~15 luma, between frames
  // of one window in flight; those recordings held it at 187 in every
  // judged frame. Pinned at 18 rather than at 29 so that
  // tuning the shade's weight is a design decision and not a test
  // failure; pinned at all because at some weight the shadow stops being
  // visible to a person, and this instrument should say so before Pete
  // has to.
  if (restControl - restStrip < 18)
    problems.push(
      `the resting window's shadow is only ${(restControl - restStrip).toFixed(0)} luma darker than the bench — ` +
        `too faint for this to distinguish a shadow from its absence, and too faint to see`,
    )
  else if (!boundary.length)
    problems.push('no frames fell in the handoff boundary — shadow opacity was not measured')
  else if (restStrip - darkestBoundary.strip > TRANSFER_LUMA_TOLERANCE)
    problems.push(
      `the handoff boundary darkened the shadow from ${restStrip.toFixed(0)} to ` +
        `${darkestBoundary.strip.toFixed(0)} luma — both translucent presenters were composited together`,
    )
  else if (palestBoundary.strip - restStrip > TRANSFER_LUMA_TOLERANCE)
    problems.push(
      `the handoff boundary lightened the shadow from ${restStrip.toFixed(0)} to ` +
        `${palestBoundary.strip.toFixed(0)} luma — neither presenter owned the translucent shadow`,
    )
  else if (!watched.length) problems.push('no frames fell in the judged stretch — nothing was measured')
  else if (worst.strip > line)
    problems.push(
      `the strip beside the airborne sheet read ${worst.strip.toFixed(0)} luma at +${worst.ms}ms, ` +
        `against ${restStrip.toFixed(0)} for the shadow and ${restControl.toFixed(0)} for bare bench — ` +
        `the shadow stayed on the desk, which is what a box-shadow does: it is painted outside the box that gets captured`,
    )
  // Printed now, so a later leg that throws cannot take the flight's findings with it.
  console.log(`  flight: ${problems.length ? 'FAIL' : 'pass'}`)
  for (const p of problems) console.log(`    ${p}`)

  await page.waitForFunction(
    () => document.querySelector('.gen-tile[data-win="scheda"]')?.dataset.filled === 'true',
    { timeout: 8000 },
  )
  // Clear the desk first. A row of pixels is scanned in from the right
  // edge of the viewport, and with four windows standing the rightmost
  // thing on a row is very often a DIFFERENT window — the first version
  // of the held funnel leg read widths of 465px and 61px on adjacent rows
  // of what is supposed to be a smooth funnel, because it was sampling
  // three sheets and a dock and averaging them. With the others put away,
  // the only thing that is not bench is the sheet under measurement.
  for (const win of ['quadrato', 'cerchio', 'triangolo']) {
    await page.evaluate((w) => {
      document
        .querySelector(`.gen-sheet[data-win="${w}"] .gen-lamp[data-role="minimize"]`)
        .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }, win)
    await sleep(120)
  }
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('.gen-tile')].every((t) => t.dataset.filled === 'true'),
    { timeout: 9000 },
  )

  // ── the reverse handoff (reverseHandoff.mjs) ────────────────────────────
  problems.push(...await reverseHandoffProblems(opened, { errors, geometry: GEO, restStrip, dropFrame: fault === 'drop-reverse-frame' }))
  await sleep(500)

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
