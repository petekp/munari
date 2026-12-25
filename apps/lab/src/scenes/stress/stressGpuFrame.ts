// Stress GPU frame — draws one frame of a `/gpu` canvas on demand and reads
// it back in the same task.
//
// The law: the read is valid only right after a synchronous draw
// (stressPixels.ts), so the section switches its canvas to
// `frameloop="manual"`, steps it with `stepGpuFrame`, and snapshots the
// canvas before returning to the event loop. A step can decline to draw while
// the GPU still holds two frames (decisions.md #116); the reader waits a frame
// and steps again, up to a bound.
//
// Ownership: sections own the frameloop switch; this module owns the step and
// the read.

import { stepGpuFrame } from '@petepetrash/munari/gpu'
import { snapshotCanvas, type CanvasRead } from './stressPixels'
import { nextFrame } from './stressHarness'

// Steps a reader tries before it gives up: a canvas holding two frames
// drains within a few display frames on any GPU the gates run on.
const STEP_ATTEMPTS = 30

/** Draws one frame of the manual canvas `canvasId` and calls `read` in the same task; null if it never drew. */
export async function afterStep<T>(canvasId: string, read: () => T): Promise<T | null> {
  for (let attempt = 0; attempt < STEP_ATTEMPTS; attempt++) {
    const step = stepGpuFrame(canvasId)
    if (step.stepped) return read()
    await nextFrame()
  }
  return null
}

/** Draws one frame of the manual canvas `canvasId` and returns a reader of it, or null if it never drew. */
export function drawAndRead(canvasId: string, canvas: HTMLCanvasElement): Promise<CanvasRead | null> {
  return afterStep(canvasId, () => snapshotCanvas(canvas))
}
