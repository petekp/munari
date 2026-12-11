// Frame step — how far one drawn frame advances a canvas's clock.
//
// The law: a frame that the loop asked for before its previous frame ended
// steps by the time since that frame, up to FRAME_STEP_CEILING_MS. The first
// frame after the loop went idle steps by at most IDLE_RESUME_STEP_MS, because
// the time since the last drawn frame is then the idle gap, which showed no
// motion. Every `onFrame` animation, scene driver and crossing ramp steps by
// this value, so each ends on time down to 1000 / FRAME_STEP_CEILING_MS frames
// a second, in coarser steps.
//
// The fault: every frame was capped at 33.3 ms, so below 30 frames a second
// every animation ran in slow motion. With frames 241 ms apart, a 400 ms
// animation took 3.1 s (m2, 2026-12-11).
//
// Ownership: each binding knows whether its loop asked for the frame while
// drawing the previous one, and passes that here (decisions.md #114).

// The step the first frame after an idle gap has always taken, one frame at
// 30 Hz. The request that woke the loop came at most one display frame earlier.
export const IDLE_RESUME_STEP_MS = 1000 / 30

// Down to 10 frames a second an animation runs at real speed after its first
// frame. Below that it slows, so a 400 ms fade still draws at least four poses
// instead of jumping to its end. In 200 frames of gpu-studio's flight handoff
// on m2's Metal, no frame the loop asked for came over 33.3 ms after the one
// before (decisions.md #114).
export const FRAME_STEP_CEILING_MS = 100

/** How far a drawn frame advances the canvas clock, given the time since the previous drawn frame. */
export function frameStepMs(sincePreviousMs: number, resumesFromIdle: boolean): number {
  if (!(sincePreviousMs > 0)) return 0
  return Math.min(sincePreviousMs, resumesFromIdle ? IDLE_RESUME_STEP_MS : FRAME_STEP_CEILING_MS)
}
