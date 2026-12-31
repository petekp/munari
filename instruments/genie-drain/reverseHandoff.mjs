// Reverse handoff — the shadow strip in the page frames around a docked
// scheda window's reveal back onto the desk.
//
// The law: the shadow keeps its resting weight through the reverse handoff
// too. The renderer approaches the same wall strip from the dock; the native
// presenter is revealed only when it has arrived. A window around that reveal
// therefore sees the normal shadow once, or the compounded shadow if both
// presenters survive into one composition. The strip must stay within
// TRANSFER_LUMA_TOLERANCE of the resting shadow across that window.
//
// The window is placed by page frame. A MutationObserver callback reads the
// clock when the slot's data-away clears, and gets the last page frame whose
// clock tick has run. The reveal first paints in that frame, when the change
// came later in the same animation frame, or in the next one, when it came
// after it. The window runs from REVEAL_FRAMES_BEFORE frames before the first
// of the two to REVEAL_FRAMES_AFTER frames from the second, so it holds both.
// The recording must show every page frame of the restore
// (recordPageFrames.mjs); a refused attempt minimizes the sheet again and
// records again. GENIE_SHADOW_FAULT=drop-reverse-frame drops one of its page
// frames.
//
// This module owns the reveal drive, its window and its verdict. No fault has
// been measured in this leg; on m2 its 11 frames read 187 luma, the resting
// shadow (2026-12-11).
//
// shadow-travels.mjs owns the desk it starts from and the resting luma it is
// judged against.

import { recordPageFrames, recordWithRetries } from '../recordPageFrames.mjs'
import { createStripScorer, TRANSFER_LUMA_TOLERANCE } from './shadowStrip.mjs'

// Before the reveal the renderer alone draws the sheet over the strip, so
// these frames judge its shadow just before the swap: four, about 67 ms at
// 60 Hz.
const REVEAL_FRAMES_BEFORE = 4
// From the reveal the sheet lingers over the page copy (Genie.tsx,
// onPresentedView), the stretch where both presenters can show the shadow:
// seven, about 117 ms at 60 Hz. Whether that spans the whole linger is not
// measured.
const REVEAL_FRAMES_AFTER = 7
// The whole window: those before, those after, and the one frame between the
// two in which the reveal can first paint.
const REVEAL_FRAMES = REVEAL_FRAMES_BEFORE + 1 + REVEAL_FRAMES_AFTER
// Page frames recorded past the drive's last one, so the recording holds an
// image of that frame or a later one, which the page-frame span check needs
// (requirePageFrameSpan).
const FRAMES_AFTER = 4

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Waits until the dock tiles of `wins` are filled, or empty. A tile changes when its window's flight has ended and a new press
 * can take the window (Genie.tsx, finishLand). The run's hard deadline is the only limit on this wait and the two in driveReveal:
 * each needs a number of drawn frames, and how long those take is the machine's.
 */
export const tilesReached = (page, wins, filled) =>
  page.waitForFunction(
    (ids, state) => ids.every((win) => document.querySelector(`.gen-tile[data-win="${win}"]`)?.dataset.filled === state),
    { timeout: 0 },
    wins,
    String(filled),
  )

/** Restores scheda from the dock; returns the last page frame whose clock tick ran before its slot's data-away cleared. */
async function driveReveal(page) {
  await page.evaluate(() => {
    window.__shadowRevealFrame = null
    const slot = document.querySelector('.gen-slot[data-win="scheda"]')
    new MutationObserver((_, observer) => {
      if (slot.dataset.away === 'true') return
      window.__shadowRevealFrame = window.__screencastClock.current()
      observer.disconnect()
    }).observe(slot, { attributes: true, attributeFilter: ['data-away'] })
    document
      .querySelector('.gen-tile[data-win="scheda"]')
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  await page.waitForFunction(() => window.__shadowRevealFrame !== null, { timeout: 0 })
  const revealFrame = await page.evaluate(() => window.__shadowRevealFrame)
  await page.waitForFunction((last) => window.__screencastClock.current() >= last, { timeout: 0 }, revealFrame + 1 + REVEAL_FRAMES_AFTER)
  return revealFrame
}

/** Records the reveal of a docked scheda; returns the strip readings around it. */
async function recordReveal(opened, errors, geometry, dropFrame) {
  const { page } = opened
  const standing = await page.evaluate(() => document.querySelector('.gen-slot[data-win="scheda"]')?.dataset.away !== 'true')
  if (standing) {
    await tilesReached(page, ['scheda'], false)
    await page.evaluate(() =>
      document
        .querySelector('.gen-sheet[data-win="scheda"] .gen-lamp[data-role="minimize"]')
        .dispatchEvent(new MouseEvent('click', { bubbles: true })),
    )
  }
  await tilesReached(page, ['scheda'], true)
  await sleep(600)
  const recording = await recordPageFrames(opened, {
    framesAfter: FRAMES_AFTER,
    dropMiddlePageFrame: dropFrame,
    pageErrors: errors,
    drive: () => driveReveal(page),
    scorerFor: () => ({ context: { strip: geometry.strip, control: geometry.control }, createScorer: createStripScorer }),
  })
  const earliest = recording.driven
  const latest = earliest + 1
  const around = recording.rows.filter((row) => row.pageFrame >= earliest - REVEAL_FRAMES_BEFORE && row.pageFrame < latest + REVEAL_FRAMES_AFTER)
  return { read: around.map((row) => row.value), pageFrames: new Set(around.map((row) => row.pageFrame)).size, span: [recording.startFrame, recording.endFrame] }
}

/** Records the reveal of the docked scheda window, retrying refused recordings, and returns this leg's problems. */
export async function reverseHandoffProblems(opened, { errors, geometry, restStrip, dropFrame }) {
  const problems = []
  const { value: reveal, refusals: revealRefusals } = await recordWithRetries('shadow-travels reverse', () => recordReveal(opened, errors, geometry, dropFrame))
  const reverseRead = reveal.read
  console.log(`  reverse: page frames ${reveal.span[0]} to ${reveal.span[1]}, ${revealRefusals} refused recordings`)
  const darkestReverse = reverseRead.reduce(
    (darkest, sample) => Math.min(darkest, sample.strip),
    Number.POSITIVE_INFINITY,
  )
  const palestReverse = reverseRead.reduce(
    (palest, sample) => Math.max(palest, sample.strip),
    Number.NEGATIVE_INFINITY,
  )
  console.log(
    `  reverse shadow range         ${darkestReverse.toFixed(0)}..${palestReverse.toFixed(0)} luma across ${reveal.pageFrames} of ${REVEAL_FRAMES} frames`,
  )
  if (reveal.pageFrames !== REVEAL_FRAMES)
    problems.push(`${reveal.pageFrames} of ${REVEAL_FRAMES} frames covered the reverse handoff boundary — it was not measured`)
  else if (restStrip - darkestReverse > TRANSFER_LUMA_TOLERANCE)
    problems.push(
      `the reverse handoff boundary darkened the shadow from ${restStrip.toFixed(0)} to ` +
        `${darkestReverse.toFixed(0)} luma — both translucent presenters were composited together`,
    )
  else if (palestReverse - restStrip > TRANSFER_LUMA_TOLERANCE)
    problems.push(
      `the reverse handoff boundary lightened the shadow from ${restStrip.toFixed(0)} to ` +
        `${palestReverse.toFixed(0)} luma — neither presenter owned the translucent shadow`,
    )
  return problems
}
