// Page-frame recording for probes — one driven change, recorded on the platform
// recorder, with proof that every page frame of it was recorded.
//
// The law: a probe that judges every frame of an interval records through
// platformRecorder (handoff-fidelity/recorders.mjs) and counts a frame only
// when the page's clock strip names it. The images must show every page frame
// from the one before the drive to the one after it (requirePageFrameSpan), or
// the recording is refused as incomplete and made again, up to RECORD_ATTEMPTS
// times; a probe whose recording is refused every time fails (recordAttempts.ts).
// A frame is timed by its page-frame number, through the clock's timeOf, never
// by a screencast timestamp: hosted Linux image timestamps ran 80+ ms ahead of
// their page frames (screencastCoverage.ts, 2026-12-01). resize-sharpness and
// gpu-pad-transitions recorded with a raw Page.startScreencast and compared
// those timestamps with Date.now(), so a skipped frame, where a one-frame fault
// hides, went unseen.
//
// The clock strip draws at the viewport's top left, 10 to 14 px down
// (installScreencastClock). A region a probe measures starts at CLOCK_CLEAR_Y or
// below, so the strip never counts as a difference.
//
// This module owns the recording and its coverage; each probe owns what its
// scorer measures.

import { recordAttempts } from './handoff-fidelity/recordAttempts.ts'
import { IncompleteScreencastError, requirePageFrameSpan } from './screencastCoverage.ts'
import { scoreScreencast } from './screencastRecording.ts'

export const RECORD_ATTEMPTS = 3
// Below the clock strip's bottom edge (14 px) and its 1 px marker.
export const CLOCK_CLEAR_Y = 16

/** The page frame the clock strip shows after two animation frames. */
export const pageFrameNow = (page) => page.evaluate(() => new Promise((resolve) =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.__screencastClock.current())))))

/** Throws when a measured rectangle, in CSS px, overlaps the clock strip. */
export function requireClearOfClock(region, label) {
  if (region.y < CLOCK_CLEAR_Y) throw new Error(`${label}: the region starts ${region.y} px down, inside the page clock strip (clear below ${CLOCK_CLEAR_Y} px)`)
}

// The rows from the last image showing startFrame or earlier to the first one
// showing endFrame or later. An unreadable clock strip among them refuses the
// recording, as the handoff planner does (handoffPlan.ts), and so does a
// skipped page frame (requirePageFrameSpan).
export function coveredSpan(rows, startFrame, endFrame) {
  const shown = rows.map((row) => row.pageFrame)
  const first = shown.findLastIndex((frame) => frame !== null && frame <= startFrame)
  const last = shown.findIndex((frame) => frame !== null && frame >= endFrame)
  if (first >= 0 && last > first && shown.slice(first, last + 1).includes(null)) {
    throw new IncompleteScreencastError('A recorded image between the first and last page frame has an unreadable page clock')
  }
  requirePageFrameSpan(shown, startFrame, endFrame)
  return rows.slice(first, Math.max(first, last) + 1)
}

/**
 * Records `drive` on an opened recorder page and scores every image in the
 * page. `scorerFor(driven)` names the in-page scorer once `drive` has returned
 * its result, so a scorer can hold the page frame a change landed on.
 * `dropMiddlePageFrame` removes the scored rows of one page frame, for the fault
 * check that a skipped frame fails the probe. `pageErrors` is the array the
 * probe fills from the page's errors: a recording during which the page threw
 * fails at once, never refused and made again, because a page that throws is a
 * result (recordAttempts.ts) and a retry could hide it. Returns
 * the scorer's summary, the rows of the covered span, and the capture.
 */
export async function recordPageFrames(opened, { drive, framesAfter, scorerFor, dropMiddlePageFrame = false, pageErrors = [] }) {
  const { page } = opened
  let startFrame = null
  let endFrame = null
  let driven
  const recorded = await opened.record(async () => {
    startFrame = await pageFrameNow(page)
    driven = await drive()
    endFrame = await pageFrameNow(page)
  }, framesAfter, async (capture) => ({ capture, scored: await scoreScreencast(page, capture, scorerFor(driven)) })).catch((error) => {
    requireNoPageErrors(pageErrors)
    throw error
  })
  requireNoPageErrors(pageErrors)
  // A deliberate fault: one page frame's rows are removed after scoring, as if
  // no image of it had arrived, so the span check must refuse the recording.
  const dropped = Math.floor((startFrame + endFrame) / 2)
  const delivered = dropMiddlePageFrame ? recorded.scored.rows.filter((row) => row.pageFrame !== dropped) : recorded.scored.rows
  const rows = coveredSpan(delivered, startFrame, endFrame)
  return { driven, startFrame, endFrame, rows, summary: recorded.scored.summary, capture: recorded.capture }
}

function requireNoPageErrors(errors) {
  if (errors.length) throw new Error(`The page threw while recording: ${errors.join('; ')}`)
}

/** Runs `once` until a recording is not refused; throws, naming each refusal, when every attempt is. */
export async function recordWithRetries(label, once) {
  const outcome = await recordAttempts(once, RECORD_ATTEMPTS, (line) => console.log(`${label}: ${line}`))
  if ('error' in outcome) throw new Error(`${label}: ${outcome.error}`)
  return { value: outcome.value, refusals: outcome.refusals.length }
}
