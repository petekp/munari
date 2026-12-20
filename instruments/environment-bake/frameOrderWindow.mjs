// Frame-order window — which recorded frames the frame-order modes judge,
// and how many of them must bake before the page stops recording.
//
// The law: the page records until FRAME_ORDER_MIN_BAKES judged frames have
// baked, for at most a time the page sets, and the page and the verdict count
// baked frames by the one rule below.
//
// The fault: the page stopped at 120 frames whatever baked. On CI's
// SwiftShader the GPU budget (decisions.md #135) let 2 to 6 of the 111
// judged frames bake, and a run with 2 failed with nothing wrong
// (run 50582880200, 2026-12-20).
//
// Ownership: environmentBakeLive.tsx records to this window;
// liveBakeVerdicts.mjs judges it.

// The first frames after <Loading> loaded, which the verdict does not judge.
export const FRAME_ORDER_UNJUDGED_FRAMES = 10
// Bakes in the judged frames below which the mode shows nothing of where a bake falls.
export const FRAME_ORDER_MIN_BAKES = 3

/** How many judged frames, of the frames recorded in order, had a bake land in them. */
export function bakedJudgedFrames(recordedFrames, bakeFrames) {
  const baked = new Set(bakeFrames)
  return recordedFrames.slice(FRAME_ORDER_UNJUDGED_FRAMES).filter((frame) => baked.has(frame)).length
}
