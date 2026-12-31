// Frame step — how far one drawn frame advances a canvas's clock.
//
// The law: a frame that the loop asked for before its previous frame ended
// steps by the time since that frame, up to FRAME_STEP_CEILING_MS. The first
// frame after the loop went idle steps by at most one observed display frame
// (the rolling median of active intervals clamped to
// [MIN_IDLE_RESUME_STEP_MS, IDLE_RESUME_STEP_MS]), falling back to
// IDLE_RESUME_STEP_MS before any active interval has been observed, because
// the time since the last drawn frame is then the idle gap, which showed no
// motion. Every `onFrame` animation, scene driver and crossing ramp steps by
// this value, so each ends on time down to 1000 / FRAME_STEP_CEILING_MS frames
// a second, in coarser steps.
//
// The fault: every frame was capped at 33.3 ms, so below 30 frames a second
// every animation ran in slow motion. With frames 241 ms apart, a 400 ms
// animation took 3.1 s (m2, 2026-12-11). On 120 Hz ProMotion displays, a fixed
// 33.3 ms idle-resume cap jumped four frames at once after an idle gap.
//
// Ownership: each binding knows whether its loop asked for the frame while
// drawing the previous one, and calls `createFrameStepClock` (decisions.md #114).

// The default and maximum step the first frame after an idle gap takes, one
// frame at 30 Hz.
export const IDLE_RESUME_STEP_MS = 1000 / 30

// Floor for the adapted idle-resume step, covering displays up to 240 Hz.
const MIN_IDLE_RESUME_STEP_MS = 1000 / 240

// Sub-3 ms active intervals are synthetic or double-fired ticks, not a display refresh.
const MIN_OBSERVED_FRAME_MS = 3

// Five active intervals ignore one or two hitch frames while adapting within three frames.
const OBSERVED_FRAME_WINDOW = 5

// Down to 10 frames a second an animation runs at real speed after its first
// frame. Below that it slows, so a 400 ms fade still draws at least four poses
// instead of jumping to its end. In 200 frames of gpu-studio's flight handoff
// on m2's Metal, no frame the loop asked for came over 33.3 ms after the one
// before (decisions.md #114).
export const FRAME_STEP_CEILING_MS = 100

/** How far a drawn frame advances the canvas clock, given the time since the previous drawn frame. */
export function frameStepMs(
  sincePreviousMs: number,
  resumesFromIdle: boolean,
  resumeStepMs: number = IDLE_RESUME_STEP_MS,
): number {
  if (!(sincePreviousMs > 0)) return 0
  const cap = Number.isFinite(resumeStepMs)
    ? Math.min(IDLE_RESUME_STEP_MS, Math.max(MIN_IDLE_RESUME_STEP_MS, resumeStepMs))
    : IDLE_RESUME_STEP_MS
  return Math.min(sincePreviousMs, resumesFromIdle ? cap : FRAME_STEP_CEILING_MS)
}

/** Tracks active frame intervals on one canvas so its idle-resume cap adapts to the display refresh rate. */
export function createFrameStepClock() {
  const samples: number[] = []
  let cursor = 0

  const resumeStepMs = (): number => {
    if (samples.length === 0) return IDLE_RESUME_STEP_MS
    const sorted = [...samples].sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)] ?? IDLE_RESUME_STEP_MS
    return Math.min(IDLE_RESUME_STEP_MS, Math.max(MIN_IDLE_RESUME_STEP_MS, median))
  }

  return {
    resumeStepMs,
    step(sincePreviousMs: number, resumesFromIdle: boolean): number {
      if (resumesFromIdle) return frameStepMs(sincePreviousMs, true, resumeStepMs())
      if (
        Number.isFinite(sincePreviousMs) &&
        sincePreviousMs >= MIN_OBSERVED_FRAME_MS &&
        sincePreviousMs <= FRAME_STEP_CEILING_MS
      ) {
        if (samples.length < OBSERVED_FRAME_WINDOW) samples.push(sincePreviousMs)
        else {
          samples[cursor] = sincePreviousMs
          cursor = (cursor + 1) % OBSERVED_FRAME_WINDOW
        }
      }
      return frameStepMs(sincePreviousMs, false)
    },
  }
}
