// Capture pacing — how often a rasterized source may capture.
//
// The law: a capture waits out a quiet gap after the last one ends, a live
// source also waits a period between starts, a selection rests as long as its
// last capture took, and a hover waits until it settles.
// Each number below carries its measurement. rasterizedSource.ts and
// settledLook.ts apply them.

/**
 * The quiet a source leaves the main thread between captures.
 *
 * Why this number (decisions.md #60): a whole-panel
 * raster costs ~88 ms of wall clock in WebKit at dpr 2, so an ungoverned
 * source captures continuously and the scene gets whatever is left. Swept
 * against scene frame rate over three conditions — idle, a hand drag, and an
 * untouched animation — as interleaved blocks in one page load: no gap
 * 51-56 fps with 36-40% of frames over 20 ms; 100 ms 59-60 fps at 17-18%;
 * 150 ms 59-60 fps at 13-15%. Pacing by a SHARE of each capture's own wall
 * clock instead scored the same at matched throughput and meters the wrong
 * quantity — a capture that yields to the frame loop between its stages
 * looks expensive, and one that blocks it straight through looks cheap.
 *
 * Measured from a capture's END: a subtree quiet for longer than the gap
 * captures at once, and a request landing inside the gap waits out its
 * remainder. So what it holds back is continuous mutation — and, for as long
 * as the gap lasts, an input echo too.
 */
export const CAPTURE_GAP_MS = 150

/**
 * The least time between the starts of two captures of a live source.
 *
 * The gap alone paces by cost: make a capture cheaper and a live source
 * simply captures more often, and the frames it costs come back. Measured
 * 2026-09-12 on a live window in Safari at 30 fps (decisions.md #62):
 * supplying fonts once took a capture from 137 to 14 ms of wall time, and
 * gap-only pacing turned that into 23 captures per 4 s instead of 13, with
 * the scene's p99 frame going from 34 to 48 ms. With this period it is 16
 * captures and a p99 of 35 — the same feel as before, with a third of the
 * main thread the captures used to take. Why this number: four pictures a
 * second of content that moves on its own, which is what the gap already
 * gave a slow engine. A source that is not live is paced by the user's
 * input, not by this.
 */
export const LIVE_PERIOD_MS = 250

/**
 * How long a hover change waits before it is captured.
 *
 * A pointer sweeping across content crosses each element twice, in and
 * out, and the browser (or the relay's twin) flips hover state on both
 * crossings. Captured at once, a sweep over a sign-in form cost eleven
 * rasters in three seconds and the wall art beside it seven, all showing
 * the same pixels (2026-09-12, Safari 18.6, decisions.md #62). So a hover
 * change is captured only once it has settled: if the hover chain is back
 * where the last raster saw it when the wait ends, there is nothing to
 * capture. Why this number: a hand crossing a 40 px field takes 40-80 ms,
 * so both crossings land inside one wait; a pointer that rests is captured
 * within 100 ms, under the 150 ms the pacing gap already puts between
 * captures, so a hover reveal is never slower than pacing made it.
 *
 * A finger's press shows after the same wait (pressLook.ts), because it may be
 * the start of a swipe.
 */
export const HOVER_SETTLE_MS = 100

/**
 * The least time between the starts of two captures of a changing selection.
 *
 * A drag moves the selection on every pointer move, and the user watches it.
 * Behind `CAPTURE_GAP_MS` it updated 4.7 times a second. Nine times a second
 * took 18 to 24% of the main thread with every frame on time (2026-12-22,
 * Chrome 159, M2 Pro).
 */
export const SELECTION_PERIOD_MS = 110

/**
 * When a changed selection may be captured. The rest after a capture is as long
 * as that capture took, so a slow one lowers the rate.
 */
export function selectionDueAt(startedAt: number, finishedAt: number): number {
  if (finishedAt === -Infinity) return -Infinity
  return Math.max(startedAt + SELECTION_PERIOD_MS, finishedAt + (finishedAt - startedAt))
}

/**
 * The longest captures wait for the module that reads a caret or a selection,
 * counted from the start of its load, so that a lift that is the first to need
 * it does not show text without it. The module loads beside the raster, which
 * takes tens of milliseconds itself.
 */
export const TEXT_MODULE_WAIT_MS = 100
