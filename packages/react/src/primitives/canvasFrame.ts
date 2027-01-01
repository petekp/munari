// Canvas frame — a `useFrame` whose delta is the canvas's frame step, on a
// three.js root that keeps at most two frames of GPU work queued.
//
// The law: a frame callback on a three.js canvas advances by `frameStepMs`
// (decisions.md #114): the time since the canvas's previous drawn frame, up to
// 100 ms, and at most 33.3 ms on the first frame after the canvas was idle.
// R3F's own delta carries the whole idle gap, so no frame callback in this
// repository reads it (the `r3f/require-frame-step` lint rule). A root draws
// only while fewer than two of its frames are unfinished on the GPU, on
// WebGPU and on WebGL alike (decisions.md #116).
//
// The faults: library controls and lab scenes capped R3F's delta at 1/30 s on
// every frame, so below 30 frames a second they ran in slow motion beside
// `onFrame` animations that stepped by #114. At 15 frames a second a
// `use1DOF` spring stepped 33 ms where an `onFrame` animation stepped 66 ms
// (architecture review, 2026-12-11). And R3F submits a frame on every display
// refresh that asks for one: on m2's SwiftShader the logo scene had up to 109
// GPU submissions unfinished at once, and on SwiftShader's GL another
// scene kept four frames unfinished (2026-12-11).
//
// Ownership: one tracker per R3F root decides, after each loop iteration,
// whether the root's next frame resumes from idle, and counts the root's
// unfinished frames. A root resumes from idle when it drew nothing in an
// iteration, or drew and asked for no further frame. A root held for the GPU
// keeps its state: the loop asked for the frame it has not drawn. A draw
// outside the loop, before a paint, may queue one frame past that limit, as
// on /gpu (framesInFlight.ts, decisions.md #126).

import { useLayoutEffect, useRef } from 'react'
import { addAfterEffect, addEffect, useFrame, useThree, type RenderCallback, type RootState } from '@react-three/fiber'
import { WebGPURenderer } from 'three/webgpu'
import { createFrameStepClock, drawsBeforePaintWithinLimit, drawsWithinLimit, frameStepMs } from '@munari/core'
import { isLibraryFrame, libraryFrame } from './libraryFrame'
import { runPaintSettles } from './paintSettle'

interface CanvasFrameTracker {
  resumesFromIdle: boolean
  drewThisLoop: boolean
  readonly frameStep: ReturnType<typeof createFrameStepClock>
  framesInFlight: number
  heldForGpu: boolean
  users: number
  readonly countSubmitted: (state: RootState) => void
  readonly readFences: () => void
  readonly stop: () => void
}

interface FrameFence {
  readonly gl: WebGL2RenderingContext
  readonly sync: WebGLSync
}

const trackers = new WeakMap<() => RootState, CanvasFrameTracker>()

// How the GPU reports that it has run the work a root submitted so far: a
// promise on WebGPU, a fence the tracker reads on WebGL 2.
function gpuProgress(state: RootState): { readonly device: GPUDevice } | { readonly gl: WebGL2RenderingContext } | null {
  const { gl } = state
  if (!(gl instanceof WebGPURenderer)) return null
  const { backend } = gl
  if ('device' in backend && backend.device instanceof GPUDevice) return { device: backend.device }
  if ('gl' in backend && backend.gl instanceof WebGL2RenderingContext) return { gl: backend.gl }
  return null
}

function retainTracker(get: () => RootState): CanvasFrameTracker {
  const existing = trackers.get(get)
  if (existing) {
    existing.users += 1
    return existing
  }
  const release = () => {
    tracker.heldForGpu = false
    const state = get()
    state.internal.active = true
    state.invalidate()
  }
  const frameFinished = () => {
    tracker.framesInFlight -= 1
    if (tracker.heldForGpu && drawsWithinLimit(tracker.framesInFlight)) release()
  }
  // WebGL changes a fence's status only between tasks, so every read in one
  // animation frame agrees. The GPU runs a context's work in order, so the
  // oldest fence finishes first.
  const fences: FrameFence[] = []
  let fencePoll = 0
  const readFences = () => {
    for (let oldest = fences[0]; oldest; oldest = fences[0]) {
      const { gl, sync } = oldest
      if (!gl.isContextLost() && gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED) break
      fences.shift()
      gl.deleteSync(sync)
      frameFinished()
    }
  }
  // While R3F's loop stops for a held or idle root, nothing else reads the
  // fences.
  const pollFences = () => {
    fencePoll = 0
    readFences()
    if (fences.length > 0) fencePoll = requestAnimationFrame(pollFences)
  }
  const fenceFrame = (gl: WebGL2RenderingContext) => {
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    if (!sync) return
    gl.flush()
    fences.push({ gl, sync })
    tracker.framesInFlight += 1
    if (fencePoll === 0) fencePoll = requestAnimationFrame(pollFences)
  }
  // R3F skips a root whose `internal.active` is false and drops its
  // invalidations, so the release asks for the frame again. R3F's loop runs
  // before the fence poll in each animation frame, so the hold reads the
  // fences itself: a frame the GPU finished before this animation frame
  // started does not hold the root for another refresh.
  const stopHold = addEffect(() => {
    if (!drawsWithinLimit(tracker.framesInFlight)) readFences()
    if (drawsWithinLimit(tracker.framesInFlight)) return
    const state = get()
    const asksForFrame = state.frameloop === 'always' || state.internal.frames > 0
    if (!asksForFrame || !state.internal.active) return
    tracker.heldForGpu = true
    state.internal.active = false
  })
  // R3F reads a root's pending frames after every root has drawn, so this is
  // where a drawn frame knows whether one was asked for before it ended.
  const countSubmitted = (state: RootState) => {
    const progress = gpuProgress(state)
    if (progress && 'device' in progress) {
      tracker.framesInFlight += 1
      progress.device.queue.onSubmittedWorkDone().then(frameFinished, frameFinished)
    } else if (progress) {
      fenceFrame(progress.gl)
    }
  }
  const stopCount = addAfterEffect(() => {
    if (tracker.heldForGpu) return
    const state = get()
    if (tracker.drewThisLoop) countSubmitted(state)
    const asksForNext = state.frameloop === 'always' || state.internal.frames > 0
    tracker.resumesFromIdle = !(tracker.drewThisLoop && asksForNext)
    tracker.drewThisLoop = false
  })
  const tracker: CanvasFrameTracker = {
    resumesFromIdle: true,
    drewThisLoop: false,
    frameStep: createFrameStepClock(),
    framesInFlight: 0,
    heldForGpu: false,
    users: 1,
    countSubmitted,
    readFences,
    stop: () => {
      stopHold()
      stopCount()
      cancelAnimationFrame(fencePoll)
      for (const { gl, sync } of fences.splice(0)) gl.deleteSync(sync)
    },
  }
  trackers.set(get, tracker)
  return tracker
}

function releaseTracker(get: () => RootState, tracker: CanvasFrameTracker): void {
  tracker.users -= 1
  if (tracker.users > 0) return
  tracker.stop()
  if (tracker.heldForGpu) {
    tracker.heldForGpu = false
    const state = get()
    state.internal.active = true
    state.invalidate()
  }
  if (trackers.get(get) === tracker) trackers.delete(get)
}

/**
 * `useFrame` with a safe `delta`, in seconds: the time since the last drawn
 * frame, at most 0.1, and at most 1/30 on the first frame after the canvas was
 * idle (decisions.md #114).
 */
export function useCanvasFrame(callback: RenderCallback, renderPriority = 0): void {
  const get = useThree((state) => state.get)
  const tracker = useRef<CanvasFrameTracker | null>(null)
  // A layout effect, so the tracker exists before useFrame's own layout
  // effect subscribes the callback.
  useLayoutEffect(() => {
    const retained = retainTracker(get)
    tracker.current = retained
    return () => {
      tracker.current = null
      releaseTracker(get, retained)
    }
  }, [get])
  const step: RenderCallback = (state, delta, frame) => {
    const current = tracker.current
    // oxlint-disable-next-line r3f/require-frame-step
    const sinceMs = delta * 1000
    const resumesFromIdle = current?.resumesFromIdle ?? true
    const isFirstCallback = current?.drewThisLoop === false
    if (current) current.drewThisLoop = true
    const stepMs = current && isFirstCallback
      ? current.frameStep.step(sinceMs, resumesFromIdle)
      : frameStepMs(sinceMs, resumesFromIdle, resumesFromIdle ? current?.frameStep.resumeStepMs() : undefined)
    callback(state, stepMs / 1000, frame)
  }
  if (isLibraryFrame(callback)) libraryFrame(step)
  useFrame(step, renderPriority)
}

// ── drawing before paint ─────────────────────────────────────────────────

const drawQueued = new WeakSet<() => RootState>()
const drawing = new WeakSet<() => RootState>()

/**
 * Whether the root's scene is being drawn by `drawBeforePaint`. That draw runs
 * no frame callbacks, so every mesh in it holds the pose the last frame placed,
 * while React has already committed the sizes of the next. A pose and a size
 * from different frames measure a wrong density (decisions.md #129).
 */
export function drawsBeforePaint(get: () => RootState): boolean {
  return drawing.has(get)
}

/**
 * Draws the root's scene once, in a microtask, so the browser's next paint
 * shows it without a mesh removed after this frame's draw (decisions.md
 * #126). It first runs pending paint settles, so it shows the state the
 * paint will. It runs no frame callbacks and leaves the root's pending frames
 * alone, so no clock or animation advances. It may queue one frame past the
 * root's limit of frames in flight, as the /gpu canvas's does, even while
 * the root waits for the GPU; a root past that, or drawn by a frame callback
 * of its own, asks for its next frame instead. A stopped or `never` root
 * draws when it is next stepped.
 */
export function drawBeforePaint(get: () => RootState): void {
  if (drawQueued.has(get)) return
  drawQueued.add(get)
  queueMicrotask(() => {
    runPaintSettles()
    drawQueued.delete(get)
    const state = get()
    const tracker = trackers.get(get)
    const stopped = !state.internal.active && !tracker?.heldForGpu
    if (stopped || state.frameloop === 'never' || state.gl.xr?.isPresenting) return
    // A WebGL 2 fence that signaled since the last frame still counts until read.
    if (tracker && !drawsBeforePaintWithinLimit(tracker.framesInFlight)) tracker.readFences()
    if (state.internal.priority > 0 || (tracker && !drawsBeforePaintWithinLimit(tracker.framesInFlight))) {
      state.invalidate()
      return
    }
    drawing.add(get)
    try {
      state.gl.render(state.scene, state.camera)
    } finally {
      drawing.delete(get)
    }
    tracker?.countSubmitted(state)
  })
}
