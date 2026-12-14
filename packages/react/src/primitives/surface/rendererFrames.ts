// Renderer frame step — three's per-frame bookkeeping, run by the app's own
// frames instead of three's animation-frame loop.
//
// The law: three's WebGPURenderer advances its node frame (frame id, the
// time that TSL `time` reads, per-frame info reset) from a
// requestAnimationFrame loop that init() starts and that runs for the
// renderer's life. three r186 offers no public way to stop it:
// setAnimationLoop(null) clears only the user callback. A canvas that draws
// on demand (decisions.md #87) still ran that loop at rest: 60 callbacks a
// second, and 9.3-12.7 ms/s of main thread on the idle Glass and cutaway
// pages against 1.0-1.5 ms/s with it stopped, as much as a blank page
// (probe:idle-render cost mode with the placement loop stopped, m2, Chrome
// 159, three rounds, 2026-12-13). A lab scene that owns its renderer paid
// the same: 14-29 ms/s per page at rest (2026-12-14).
//
// So the owner gives three's loop a frame context whose requestAnimationFrame
// only keeps the step, and runs that step once before each frame it draws.
// three's own step code still does the work, so frame ids advance once per
// drawn frame and TSL time is wall-clock time at each draw, as it was under
// three's loop. TSL deltaTime is not: it spans the time since the last drawn
// frame, which after a rest is the whole rest.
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
//
// Ownership: this module owns the swap and its undo. SurfaceCanvas takes its
// own renderer's frames (surfaceRendererFrames.tsx); an app that creates a
// WebGPURenderer itself takes that one's.

import type { WebGPURenderer } from 'three/webgpu'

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

/** A renderer's frame step, taken off three's animation-frame loop. */
export interface RendererFrames {
  /** Advances the renderer's frame: frame id, TSL `time`, per-frame info. Call it once before each frame you draw. */
  step(): void
  /** Ends the take: three's loop stays stopped and gets back the context it had. Call it before disposing the renderer. */
  release(): void
}

const taken = new WeakSet<WebGPURenderer>()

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

const UNTAKEN: RendererFrames = { step() {}, release() {} }

/**
 * Stops three's own animation-frame loop on a renderer the app draws itself,
 * so a page at rest runs no frame callbacks. Call it after `renderer.init()`
 * resolves, call `step()` before each frame you draw, and `release()` before
 * `renderer.dispose()`. When this three has no loop of the shape r186 has,
 * three keeps its loop and `step` and `release` do nothing.
 */
export function takeRendererFrames(renderer: WebGPURenderer): RendererFrames {
  if (!renderer.initialized) throw new Error('takeRendererFrames needs an initialized renderer: await renderer.init() first')
  if (taken.has(renderer)) throw new Error('takeRendererFrames: this renderer\'s frames are already taken; release() them first')
  const loop = rendererLoop(renderer)
  if (!loop) return UNTAKEN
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
  taken.add(renderer)
  let released = false
  return {
    step: () => {
      const step = pending
      pending = null
      step?.(performance.now())
    },
    // A WebXR session swaps in its own context and restores this one when it
    // ends (three r186 XRManager), so only this context is given back.
    release: () => {
      if (released) return
      released = true
      taken.delete(renderer)
      if (loop.getContext() !== frames) return
      loop.stop()
      loop.setContext(previous)
    },
  }
}
