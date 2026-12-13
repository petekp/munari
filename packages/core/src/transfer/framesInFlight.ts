// Frames in flight — how much GPU work a canvas lets queue, on both
// bindings.
//
// The law: a canvas draws a frame only while fewer than
// MAX_FRAMES_IN_FLIGHT of its frames are unfinished on the GPU (decisions.md
// #116). A draw that a removal asks for before the next paint may queue one
// frame past that, so the paint that drops a Surface from the page drops it
// from the scene too (decisions.md #126).
//
// The faults: R3F submitted a frame on every display refresh that asked for
// one, and m2's SwiftShader had up to 109 submissions unfinished at once
// (2026-12-11). Holding a removal's draw to the frame limit left the scene a
// frame behind the page on a slow GPU, where two frames are usually still
// queued right after a frame's draw: CI run 49043959865 (SwiftShader) failed
// gate:gpu with "draws 10 -> 10". The /gpu canvas and the three.js root kept
// that limit apart, at 3 and 2, so a removal drew before the paint at
// different depths per binding.
//
// Ownership: the /gpu SurfaceCanvas and canvasFrame.ts count each canvas's
// unfinished frames and ask these.

/** Frames of GPU work a canvas lets queue before it waits for one to finish (decisions.md #116). */
export const MAX_FRAMES_IN_FLIGHT = 2

/** Whether a canvas with `framesInFlight` unfinished frames may draw its next frame now. */
export function drawsWithinLimit(framesInFlight: number): boolean {
  return framesInFlight < MAX_FRAMES_IN_FLIGHT
}

/** Whether a removal's draw before the next paint may queue now; else it waits for the next frame (decisions.md #126). */
export function drawsBeforePaintWithinLimit(framesInFlight: number): boolean {
  return framesInFlight <= MAX_FRAMES_IN_FLIGHT
}
