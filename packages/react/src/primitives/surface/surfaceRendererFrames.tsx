// Renderer frame step — three's per-frame bookkeeping, run by the Canvas's
// own frames instead of three's animation-frame loop.
//
// The law: three's WebGPURenderer advances its node frame (frame id, the
// time that TSL `time` reads, per-frame info reset) from a
// requestAnimationFrame loop that init() starts and that runs for the
// renderer's life. three r186 offers no public way to stop it:
// setAnimationLoop(null) clears only the user callback. SurfaceCanvas draws
// on demand (decisions.md #87), so that loop was the one thing an idle
// canvas still ran: 60 callbacks a second, and 9.3-12.7 ms/s of main thread
// on the idle Glass and cutaway pages against 1.0-1.5 ms/s with it stopped,
// as much as a blank page (probe:idle-render cost mode with the placement
// loop stopped, m2, Chrome 159, three rounds, 2026-12-13).
//
// So the host gives three's loop a frame context whose requestAnimationFrame
// only keeps the step, and runs that step once at the start of each Canvas
// frame. three's own step code still does the work, so frame ids advance
// once per drawn frame and TSL time is wall-clock time at each draw, as it
// was under three's loop. TSL deltaTime is not: it spans the time since the
// last drawn frame, which after a rest is the whole rest. No munari or lab
// material reads it.
//
// The seam is private to three: the renderer's `_animation` field and its
// start, stop, getContext and setContext methods. When this three has no
// such field, three's loop keeps running and the page pays its cost;
// gate:idle-zero fails on that loop's callbacks at rest, and on a drawn frame
// whose frame id did not advance. three's dev branch adds the public route
// after r187: `renderer.frameAutoUpdate = false` keeps render() from starting
// the loop, and `renderer.updateFrame()` runs the step
// (mrdoob/three.js#35778, merged 2026-12-09). This module moves to it when
// munari's three peer reaches the first release that carries it.

import { useLayoutEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { WebGPURenderer } from 'three/webgpu'

interface FrameContext {
  requestAnimationFrame(step: FrameRequestCallback): number
  cancelAnimationFrame(handle: number): void
}

interface RendererLoop {
  start(): void
  stop(): void
  getContext(): FrameContext | null
  setContext(context: FrameContext | null): void
}

interface RendererFrames {
  /** Runs one frame step, if three asked for one. */
  step(): void
  /** Stops three's loop and gives it back the context it had, without restarting it. */
  release(): void
}

// Before every scene callback, so each one reads this frame's node time.
const BEFORE_SCENE_CALLBACKS = Number.MIN_SAFE_INTEGER

function rendererLoop(renderer: WebGPURenderer): RendererLoop | null {
  if (!('_animation' in renderer)) return null
  // SAFETY: three r186's private Animation (src/renderers/common/Animation.js);
  // every method is checked below before the loop is used.
  const loop = renderer._animation as Partial<RendererLoop> | null
  const { start, stop, getContext, setContext } = loop ?? {}
  if (!loop || !(start instanceof Function) || !(stop instanceof Function) || !(getContext instanceof Function) || !(setContext instanceof Function)) return null
  return {
    start: () => start.call(loop),
    stop: () => stop.call(loop),
    getContext: () => getContext.call(loop),
    setContext: (context) => setContext.call(loop, context),
  }
}

/**
 * Moves the renderer's frame step off requestAnimationFrame, or returns null
 * when the renderer has no loop of the shape three r186 has.
 */
export function takeRendererFrames(renderer: WebGPURenderer): RendererFrames | null {
  const loop = rendererLoop(renderer)
  if (!loop) return null
  const previous = loop.getContext()
  let pending: FrameRequestCallback | null = null
  const frames: FrameContext = {
    requestAnimationFrame: (step) => {
      pending = step
      return 1
    },
    cancelAnimationFrame: () => {
      pending = null
    },
  }
  loop.stop()
  loop.setContext(frames)
  loop.start()
  return {
    step: () => {
      const step = pending
      pending = null
      step?.(performance.now())
    },
    // A WebXR session swaps in its own context and restores this one when it
    // ends (three r186 XRManager), so only this context is given back.
    release: () => {
      if (loop.getContext() !== frames) return
      loop.stop()
      loop.setContext(previous)
    },
  }
}

/** Runs the renderer's frame step at the start of each frame this Canvas draws. */
export function SurfaceRendererFrames(): null {
  const gl = useThree((state) => state.gl)
  const frames = useRef<RendererFrames | null>(null)
  // A layout effect, so the step is in place before the Canvas's first frame.
  useLayoutEffect(() => {
    const taken = gl instanceof WebGPURenderer ? takeRendererFrames(gl) : null
    frames.current = taken
    return () => {
      frames.current = null
      taken?.release()
    }
  }, [gl])
  useFrame(() => frames.current?.step(), BEFORE_SCENE_CALLBACKS)
  return null
}
