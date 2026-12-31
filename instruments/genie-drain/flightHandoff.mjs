// Flight handoff — the shadow strip in the page frames from a minimize click on
// the scheda window until its airborne sheet has stood in for the page copy.
//
// The law: the shadow keeps its resting weight while the sheet takes over from
// the page copy, and goes with the sheet. The frames up to the takeover stay
// within TRANSFER_LUMA_TOLERANCE of the resting shadow, and the frames after it
// stay nearer the shadow than the bench. It reads them while the sheet stands
// exactly where the window stood, so the strip is the same pixels whether the
// DOM or the texture holds them.
//
// Every stretch is a count of page frames from the click and from the page
// copy's hide, so each run judges the same number of frames however long the
// machine takes to draw one. The judged stretch was 450 ms until 2026-12-30:
// CI's software renderer draws a frame in 300-450 ms, so it judged one or two
// frames there, and none in run 52858597995, which failed.
//
// A count alone would let a slow machine's sheet start to pour inside the
// stretch, so the check serves the scene with a slower Shift-click
// (sourcePatches.mjs). The press, the takeoff, the clock drive and the handoff
// are the ones a user's press runs. A hand holding the sheet was the other way
// to keep it square; it would run the grab drive instead.
//
// This module owns the flight's drive, its stretches and its verdict, and
// sending the slowed sheet on to the dock. shadow-travels.mjs owns the scene.

import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { recordPageFrames, recordWithRetries, requireClearOfClock } from '../recordPageFrames.mjs'
import { pageCopyHideFrame, watchPageCopyHide } from './pageCopyHide.mjs'
import { createStripScorer, measureShadowStrip, TRANSFER_LUMA_TOLERANCE } from './shadowStrip.mjs'

// The page copy must hide within this many page frames of the click: 1 s at 60 Hz.
const SWAP_DEADLINE_FRAMES = 60
// From the hide's first frame the page copy and the sheet may still overlap, so
// these frames are read against the boundary's tolerance: the same seven the
// reveal reads after its own swap (reverseHandoff.mjs).
const BOUNDARY_FRAMES_AFTER_HIDE = 7
// The airborne sheet is judged over the next twelve page frames, as many as the
// reverse leg reads. The sheet stands still for them, so each repeats the same
// reading; twelve cost CI's renderer about 5 s.
const JUDGED_FRAMES = 12
// Past this share of the journey the sheet is no longer square, and the strip is
// no longer where the shadow is.
const MAX_POURED = 0.03
// The first transfer frames are a separate concern from whether the shadow
// travels. The old presenter and the renderer can briefly occupy the same
// pixels while the handoff happens; an opaque window hides that overlap, but two
// translucent shadows compound into a dark flash. Read that boundary too.
// The strip must stay nearer the shadow than the bench for every frame
// in that stretch. Halfway is the only non-arbitrary line between two
// measured grounds, and a strip that lost its shadow does not land near
// it — it lands on the bench exactly.
const MIDPOINT = 0.5
// The last page frames before the click. The resting luma is their median, and
// three is the fewest that keeps one odd frame from setting it.
const REST_FRAMES = 3
// Page frames recorded past the drive's last one, so the recording holds an
// image of that frame or a later one, which the page-frame span check needs
// (requirePageFrameSpan); the same count gpu-pad-transitions and
// resize-sharpness record.
const FRAMES_AFTER = 4

/** Waits until the page clock shows `frame`. The run's hard deadline is its only limit: how long a frame takes is the machine's. */
const pageFrameReached = (page, frame) =>
  page.waitForFunction((last) => window.__screencastClock.current() >= last, { timeout: 0 }, frame)

/**
 * Rests, shift-clicks scheda's minimize lamp, and waits out the judged frames.
 * Returns the last page frame before the click, the last one before the page
 * copy hid (null when it never did), the last of the handoff boundary, and how
 * much of its journey the sheet had poured by the last judged frame.
 */
async function driveFlight(page) {
  const from = await page.evaluate(() => window.__screencastClock.current())
  await pageFrameReached(page, from + REST_FRAMES)
  await watchPageCopyHide(page, 'scheda')
  await page.evaluate(() => {
    window.__shadowPressFrame = null
    document.querySelector('.gen-sheet[data-win="scheda"] .gen-lamp[data-role="minimize"]').addEventListener('click',()=>{
      window.__shadowPressFrame = window.__screencastClock.current()
    },{once:true})
  })

  // Shift-click: the slow flight the source patch slows further.
  const lamp = await page.evaluate(() => {
    const b = document
      .querySelector('.gen-sheet[data-win="scheda"] .gen-lamp[data-role="minimize"]')
      .getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
  })
  await page.keyboard.down('Shift')
  await page.mouse.click(lamp.x, lamp.y)
  await page.keyboard.up('Shift')
  const pressFrame = await page.evaluate(() => window.__shadowPressFrame)
  if (!Number.isInteger(pressFrame)) throw new Error('The minimize click was not observed')

  const hideFrame = await pageCopyHideFrame(page, pressFrame + SWAP_DEADLINE_FRAMES)
  if (hideFrame === null) return { pressFrame, hideFrame, boundaryEnd: pressFrame + SWAP_DEADLINE_FRAMES, poured: 0 }
  // The hide first paints in hideFrame or in the frame after it (pageCopyHide.mjs).
  const boundaryEnd = hideFrame + 1 + BOUNDARY_FRAMES_AFTER_HIDE
  await pageFrameReached(page, boundaryEnd + JUDGED_FRAMES)
  const poured = await page.evaluate(() =>
    Number(document.querySelector('.gen-tile[data-win="scheda"]').style.getPropertyValue('--gen-progress')))
  return { pressFrame, hideFrame, boundaryEnd, poured }
}

/** Sends the slowed sheet on to the dock: a hand catches it by its titlebar, and Escape lets it go. */
export async function dockSheet(page) {
  const bar = await page.evaluate(() => {
    const b = document.querySelector('.gen-sheet[data-win="scheda"] .gen-titlebar').getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
  })
  await page.mouse.move(bar.x, bar.y)
  await page.mouse.down()
  await page.keyboard.press('Escape')
  await page.mouse.up()
}

/** Loads the scene on a fresh page and records the flight. */
async function recordOnce(openScene, dropFrame) {
  const { opened, errors } = await openScene()
  try {
    const geometry = await measureShadowStrip(opened.page)
    console.log(
      `  drop ${geometry.drop}px   strip x ${geometry.strip.x0}..${geometry.strip.x1}   control x ${geometry.control.x0}..${geometry.control.x1}   y ${geometry.strip.y0}..${geometry.strip.y1}`,
    )
    if (!(geometry.drop > 0 && geometry.strip.y1 > geometry.strip.y0)) throw new Error('The shadow strip has no measurable area')
    requireClearOfClock({ y: geometry.strip.y0 }, 'the shadow strip')
    const recording = await recordPageFrames(opened, {
      framesAfter: FRAMES_AFTER,
      dropMiddlePageFrame: dropFrame,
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

/** Records the flight, retrying refused recordings; the page stays open for the later legs. */
export async function recordFlight(openScene, dropFrame) {
  const { value, refusals } = await recordWithRetries('shadow-travels flight', () => recordOnce(openScene, dropFrame))
  return { ...value, refusals }
}

/** Prints the flight's readings; returns its problems, the resting shadow's luma, and whether the page copy hid. */
export function judgeFlight({ geometry, recording, refusals }, dumpDir) {
  const problems = [...geometry.clear]
  const { pressFrame, hideFrame, boundaryEnd, poured } = recording.driven
  console.log(`  flight: page frames ${recording.startFrame} to ${recording.endFrame}, ${refusals} refused recordings`)
  if (hideFrame === null)
    problems.push(
      `the page copy was still visible ${SWAP_DEADLINE_FRAMES} page frames in — the strip was reading the DOM's own shadow`,
    )
  if (poured > MAX_POURED)
    problems.push(`the sheet had poured ${(poured * 100).toFixed(1)}% of its journey in the judged frames — it was no longer square`)

  const read = recording.rows.map((row) => ({ index: row.index, frame: row.pageFrame - pressFrame, ...row.value }))
  if (!read.length || read.some(row=>!Number.isFinite(row.strip)||!Number.isFinite(row.control)))
    throw new Error('The shadow recording has missing or invalid pixels')

  // Placed by page frame, counted from the click. The macOS screencast can
  // deliver one page frame twice, so a stretch counts page frames, not images.
  const framesFrom = (first, last) => read.filter((row) => row.frame >= first && row.frame <= last)
  const pageFrames = (rows) => new Set(rows.map((row) => row.frame)).size
  const lastBoundary = boundaryEnd - pressFrame
  const rest = framesFrom(1 - REST_FRAMES, 0)
  const boundary = framesFrom(1, lastBoundary)
  const watched = hideFrame === null ? [] : framesFrom(lastBoundary + 1, lastBoundary + JUDGED_FRAMES)
  const med = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1] ?? 0
  const restStrip = med(rest.map((r) => r.strip))
  if (!rest.length) throw new Error('No native shadow frame preceded the minimize click')
  const restControl = med(rest.map((r) => r.control))
  const line = restStrip + (restControl - restStrip) * MIDPOINT
  const darkestBoundary = boundary.reduce(
    (a, b) => (b.strip < a.strip ? b : a),
    { frame: -1, strip: Number.POSITIVE_INFINITY },
  )
  const palestBoundary = boundary.reduce(
    (a, b) => (b.strip > a.strip ? b : a),
    { frame: -1, strip: Number.NEGATIVE_INFINITY },
  )
  const worst = watched.reduce((a, b) => (b.strip > a.strip ? b : a), { frame: -1, strip: -1 })

  console.log(`  at rest: shadow ${restStrip.toFixed(0)} luma, bench ${restControl.toFixed(0)} luma`)
  console.log(
    `  transfer shadow range        ${darkestBoundary.strip.toFixed(0)}..${palestBoundary.strip.toFixed(0)} luma`,
  )
  console.log(`  page copy hid                ${hideFrame === null ? 'never' : `at +${hideFrame - pressFrame} frames`}`)
  console.log(`  frames judged                ${pageFrames(watched)} of ${JUDGED_FRAMES}, sheet ${(poured * 100).toFixed(1)}% poured by the last`)
  console.log(
    `  palest the strip ever got    ${worst.strip.toFixed(0)} luma at +${worst.frame} frames (line at ${line.toFixed(0)})`,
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
  else if (pageFrames(watched) !== JUDGED_FRAMES)
    problems.push(`${pageFrames(watched)} of ${JUDGED_FRAMES} frames fell in the judged stretch — the flight was not measured`)
  else if (worst.strip > line)
    problems.push(
      `the strip beside the airborne sheet read ${worst.strip.toFixed(0)} luma at +${worst.frame} frames, ` +
        `against ${restStrip.toFixed(0)} for the shadow and ${restControl.toFixed(0)} for bare bench — ` +
        `the shadow stayed on the desk, which is what a box-shadow does: it is painted outside the box that gets captured`,
    )
  // Printed now, so a later leg that throws cannot take the flight's findings with it.
  console.log(`  flight: ${problems.length ? 'FAIL' : 'pass'}`)
  for (const p of problems) console.log(`    ${p}`)
  return { problems, restStrip, tookOff: hideFrame !== null }
}
