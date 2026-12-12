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
// GPU submissions unfinished at once, and on SwiftShader's GL the crystal and
// polymer scenes kept four frames unfinished (2026-12-11).
//
// Ownership: one tracker per R3F root decides, after each loop iteration,
// whether the root's next frame resumes from idle, and counts the root's
// unfinished frames. A root resumes from idle when it drew nothing in an
// iteration, or drew and asked for no further frame. A root held for the GPU
// keeps its state: the loop asked for the frame it has not drawn.

import { useLayoutEffect, useRef } from 'react'
import { addAfterEffect, addEffect, useFrame, useThree, type RenderCallback, type RootState } from '@react-three/fiber'
import { WebGPURenderer } from 'three/webgpu'
import { frameStepMs } from '@munari/core'

// Frames of GPU work a root lets queue before it waits for one to finish
// (decisions.md #116).
const MAX_FRAMES_IN_FLIGHT = 2

interface CanvasFrameTracker {
  resumesFromIdle: boolean
  drewThisLoop: boolean
  framesInFlight: number
  heldForGpu: boolean
  users: number
  readonly stop: () => void
}

const trackers = new WeakMap<() => RootState, CanvasFrameTracker>()

// Settles once the GPU has run the work the root submitted so far. WebGL updates
// a fence's status only between tasks, so its fence is read once per animation frame.
function submittedWorkDone(state: RootState): Promise<void> | null {
  const { gl } = state
  if (!(gl instanceof WebGPURenderer)) return null
  const { backend } = gl
  if ('device' in backend && backend.device instanceof GPUDevice) return backend.device.queue.onSubmittedWorkDone()
  if ('gl' in backend && backend.gl instanceof WebGL2RenderingContext) return fenceDone(backend.gl)
  return null
}

function fenceDone(gl: WebGL2RenderingContext): Promise<void> {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
  if (!fence) return Promise.resolve()
  gl.flush()
  return new Promise((resolve) => {
    const poll = () => {
      if (!gl.isContextLost() && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) {
        requestAnimationFrame(poll)
        return
      }
      gl.deleteSync(fence)
      resolve()
    }
    requestAnimationFrame(poll)
  })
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
    if (tracker.heldForGpu && tracker.framesInFlight < MAX_FRAMES_IN_FLIGHT) release()
  }
  // R3F skips a root whose `internal.active` is false and drops its
  // invalidations, so the release asks for the frame again.
  const stopHold = addEffect(() => {
    if (tracker.framesInFlight < MAX_FRAMES_IN_FLIGHT) return
    const state = get()
    const asksForFrame = state.frameloop === 'always' || state.internal.frames > 0
    if (!asksForFrame || !state.internal.active) return
    tracker.heldForGpu = true
    state.internal.active = false
  })
  // R3F reads a root's pending frames after every root has drawn, so this is
  // where a drawn frame knows whether one was asked for before it ended.
  const stopCount = addAfterEffect(() => {
    if (tracker.heldForGpu) return
    const state = get()
    if (tracker.drewThisLoop) {
      const done = submittedWorkDone(state)
      if (done) {
        tracker.framesInFlight += 1
        done.then(frameFinished, frameFinished)
      }
    }
    const asksForNext = state.frameloop === 'always' || state.internal.frames > 0
    tracker.resumesFromIdle = !(tracker.drewThisLoop && asksForNext)
    tracker.drewThisLoop = false
  })
  const tracker: CanvasFrameTracker = {
    resumesFromIdle: true,
    drewThisLoop: false,
    framesInFlight: 0,
    heldForGpu: false,
    users: 1,
    stop: () => {
      stopHold()
      stopCount()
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
    get().internal.active = true
  }
  if (trackers.get(get) === tracker) trackers.delete(get)
}

/**
 * `useFrame` with the canvas's frame step as `delta`, in seconds: the time
 * since the previous drawn frame, up to 0.1 s, and at most 1/30 s on the first
 * frame after the canvas was idle (decisions.md #114).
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
  useFrame((state, delta, frame) => {
    const current = tracker.current
    const resumesFromIdle = current?.resumesFromIdle ?? true
    if (current) current.drewThisLoop = true
    // oxlint-disable-next-line r3f/require-frame-step
    callback(state, frameStepMs(delta * 1000, resumesFromIdle) / 1000, frame)
  }, renderPriority)
}
