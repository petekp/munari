// Stress motion GPU frames — which animation frames a `/gpu` canvas drew
// while it was woken, which it held for the GPU, and which it left undrawn
// for any other reason.
//
// The law: a canvas may hold a frame while the GPU has not finished its
// earlier ones (decisions.md #116), and how many it holds depends on the
// machine. So a held frame is counted apart, and only the rest count against
// the canvas. `getGpuHostStats().framePending` cannot tell them apart: it is
// true for a frame held for the GPU and for one the canvas never got to.
//
// The fault: the check compared two reads of the canvas's draw count, each
// made inside an animation frame callback. A canvas that held a frame asked
// for its next one after the reader had, so from then on it drew after the
// reader, and one held frame read as two undrawn ones. CI run 50955693095
// failed 4 of 150 runs with "17 renders in 19 woken frames" (2026-12-21).
// Each draw is therefore put in the animation frame it was submitted in.
//
// Ownership: the canvas owns when it draws. This module counts the canvas's
// unfinished frames itself, from the browser's completions, so a canvas that
// miscounts its own is not excused.

import type { RestClock } from '@petepetrash/munari'
import { drawsWithinLimit } from '@petepetrash/munari/advanced'
import type { StressContext } from './stressHarness'

type FrameTime = AnimationTimeline['currentTime']

/** Follows the frames a `/gpu` canvas submits. */
export interface GpuFrameWatch {
  /** Frames submitted that the GPU has not finished. */
  unfinished(): number
  /** Whether a frame was submitted in the animation frame at `time`. */
  drewAt(time: FrameTime): boolean
  stop(): void
}

/**
 * Starts following. Call it while the canvas is idle: a frame already
 * submitted is not counted. It follows every canvas on the page, so the
 * `/gpu` canvas must be the only one drawing.
 */
export function watchGpuFrames(): GpuFrameWatch {
  const queue = GPUQueue.prototype
  const workDone = queue.onSubmittedWorkDone
  const drawn = new Set<FrameTime>()
  let unfinished = 0
  const finish = () => { unfinished -= 1 }
  queue.onSubmittedWorkDone = function (this: GPUQueue) {
    const done = workDone.call(this)
    drawn.add(document.timeline.currentTime)
    unfinished += 1
    void done.then(finish, finish)
    return done
  }
  return {
    unfinished: () => unfinished,
    drewAt: (time) => drawn.has(time),
    stop: () => { queue.onSubmittedWorkDone = workDone },
  }
}

/** One animation frame the clock was woken for. */
export interface WokenFrame {
  readonly time: FrameTime
  /** The canvas had as many unfinished frames as it may queue. */
  readonly gpuBehind: boolean
}

/** Wakes the clock on every frame for `ms` and returns those frames. */
export async function wokenGpuFrames(ctx: StressContext, clock: RestClock, watch: GpuFrameWatch, ms: number): Promise<WokenFrame[]> {
  const frames: WokenFrame[] = []
  const end = performance.now() + ms
  while (performance.now() < end && !ctx.signal.aborted) {
    clock.wake()
    // fixed-wait: the check reads the canvas once in every animation frame of the window
    await ctx.frames(1)
    // No completion arrives between two callbacks of one frame, so the canvas saw this count in any frame it left undrawn.
    frames.push({ time: document.timeline.currentTime, gpuBehind: !drawsWithinLimit(watch.unfinished()) })
  }
  return frames
}

/**
 * Counts what the canvas did in `frames`. Call it in a later frame than the
 * last of them: the canvas can draw after the reader's callback in its frame.
 */
export function sortWokenFrames(frames: readonly WokenFrame[], watch: GpuFrameWatch) {
  const undrawn = frames.filter((frame) => !watch.drewAt(frame.time))
  return { drawn: frames.length - undrawn.length, heldForGpu: undrawn.filter((frame) => frame.gpuBehind).length }
}
