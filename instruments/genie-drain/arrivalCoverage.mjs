// Arrival coverage — did the recording show every page frame from the press to the sheet's arrival?
//
// Split from restore-flash.mjs, which holds the gate's verdicts; this holds the one
// question about the recording itself. The rule is screencastCoverage.ts's.
import { IncompleteScreencastError, requirePageFrameCoverage } from '../screencastCoverage.ts'

/** Null when every page frame from the press to the arrival is in a recorded image, else why the recording is incomplete. */
export function coverageGap(recorded, observed, pressedAt, arrival) {
  try {
    requirePageFrameCoverage(recorded, pressedAt, arrival.t)
    return null
  } catch (error) {
    if (!(error instanceof IncompleteScreencastError)) throw error
    const base = observed[0].pageFrame ?? 0
    // Each entry is the image's time after the press and the page frame it shows.
    const shown = observed.map((frame) => `${Math.round(frame.t - pressedAt)}ms:${frame.pageFrame === null ? '?' : frame.pageFrame - base}`)
    return `${error.message} [${shown.join(' ')}]`
  }
}
