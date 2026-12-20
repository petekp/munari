// Stress three.js frame — reads what a three.js `SurfaceCanvas` drew, inside
// the task that drew it.
//
// The law: a WebGPU canvas's texture is valid to read only in the task that
// rendered it (stressPixels.ts), so a reader wraps the renderer's `render`
// and samples after each call returns, for a few frames, and keeps the last
// sample. A frame can render more than once; the last call that reached the
// canvas is the frame the page showed.
//
// Ownership: sections choose what to sample; this module owns the wrap, its
// restore and the frame count.

import { nextFrame } from './stressHarness'
import { snapshotCanvas, type CanvasRead } from './stressPixels'

interface Renders {
  render(...args: never[]): void
}

// Frames a sample window stays open: the first frame after a state change may
// still carry the old pose, so a window longer than the draw pipeline's depth
// ends on a settled frame.
const SAMPLE_FRAMES = 4

/** Samples the canvas after each render for a few frames and returns the last sample, or null when nothing rendered. */
export async function sampleRendered<T>(renderer: Renders, canvas: HTMLCanvasElement, sample: (read: CanvasRead) => T): Promise<T | null> {
  const original = renderer.render
  let latest: T | null = null
  renderer.render = (...args: never[]) => {
    original.apply(renderer, args)
    latest = sample(snapshotCanvas(canvas))
  }
  try {
    for (let frame = 0; frame < SAMPLE_FRAMES; frame++) await nextFrame()
  } finally {
    renderer.render = original
  }
  return latest
}
