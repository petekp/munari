// Canvas draws — the wait for a frame a canvas drew, for probes that read state a
// three.js root writes in its frame callbacks.
//
// A three.js root skips its frame, frame callbacks included, while two of its frames
// are unfinished on the GPU (decisions.md #116). A probe that changes
// something, waits a fixed number of animation frames and then reads what a frame
// callback writes can therefore read the state from before its change on a slow GPU.
// Waiting for a canvas draw that starts after the change rules that out: the root
// runs its frame callbacks before it draws.
//
// `installCanvasDrawClock` runs in the page, before any page script, through
// `page.evaluateOnNewDocument`. It records when each canvas last took a WebGPU
// texture to present or ran a WebGL draw call into its own framebuffer. A WebGL draw
// into a framebuffer object, such as a PMREM bake or a render target, does not count:
// it can run outside a frame, and it puts nothing on the canvas. It cannot see a
// canvas drawn by a worker.

/** Runs in the page; installs `globalThis.__canvasDrawn`. */
export function installCanvasDrawClock() {
  const drawnAt = new WeakMap()
  const offscreenTarget = new WeakSet()
  // WebGL's FRAMEBUFFER and DRAW_FRAMEBUFFER targets; both set where draws land.
  const DRAW_TARGETS = [0x8d40, 0x8ca9]
  const wrap = (prototype, name, before) => {
    if (!prototype || !(name in prototype)) return
    const original = prototype[name]
    prototype[name] = function (...args) {
      before(this, args)
      return original.apply(this, args)
    }
  }
  const mark = (context) => {
    if (context.canvas && !offscreenTarget.has(context)) drawnAt.set(context.canvas, performance.now())
  }
  wrap(globalThis.GPUCanvasContext?.prototype, 'getCurrentTexture', mark)
  for (const context of [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext]) {
    wrap(context?.prototype, 'bindFramebuffer', (gl, [target, framebuffer]) => {
      if (!DRAW_TARGETS.includes(target)) return
      if (framebuffer) offscreenTarget.add(gl)
      else offscreenTarget.delete(gl)
    })
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) wrap(context?.prototype, name, mark)
  }
  globalThis.__canvasDrawn = {
    /** Resolves on the first animation frame after `canvas` drew a frame that started after `since`. */
    async after(since, canvas, limitFrames = 600) {
      if (!canvas) throw new Error('__canvasDrawn.after needs the canvas whose frame it waits for')
      for (let waited = 0; (drawnAt.get(canvas) ?? -Infinity) <= since; waited++) {
        if (waited > limitFrames) throw new Error(`the canvas drew no frame in ${limitFrames} animation frames`)
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
    },
  }
}

/**
 * Asks the page's three.js root (`window.__r3f`, the R3F state the lab scenes
 * publish once their renderer starts) for a frame, then waits for that root's
 * canvas to draw a frame that starts after the ask. A draw on another canvas,
 * such as a capture's, does not count.
 */
export function afterRootFrame(page) {
  return page.evaluate(async () => {
    for (let waited = 0; !window.__r3f; waited++) {
      if (waited > 600) throw new Error('the page published no three.js root as window.__r3f in 600 animation frames')
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    const root = window.__r3f
    const since = performance.now()
    root.invalidate()
    await globalThis.__canvasDrawn.after(since, root.gl.domElement)
  })
}
