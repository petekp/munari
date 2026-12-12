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
// texture to present or ran a WebGL draw call. A draw into an offscreen target counts
// for the WebGL canvas that made it, which still means its frame ran. It cannot see a
// canvas drawn by a worker.

/** Runs in the page; installs `globalThis.__canvasDrawn`. */
export function installCanvasDrawClock() {
  const drawnAt = new WeakMap()
  let lastAt = -Infinity
  const mark = (canvas) => {
    lastAt = performance.now()
    if (canvas) drawnAt.set(canvas, lastAt)
  }
  const wrap = (prototype, name) => {
    if (!prototype || !(name in prototype)) return
    const original = prototype[name]
    prototype[name] = function (...args) {
      mark(this.canvas)
      return original.apply(this, args)
    }
  }
  wrap(globalThis.GPUCanvasContext?.prototype, 'getCurrentTexture')
  for (const context of [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext]) {
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) wrap(context?.prototype, name)
  }
  const drawnSince = (since, canvas) => (canvas ? drawnAt.get(canvas) ?? -Infinity : lastAt) > since
  globalThis.__canvasDrawn = {
    /**
     * Resolves on the first animation frame after `canvas` (any canvas when it is
     * omitted) drew a frame that started after `since`.
     */
    async after(since = performance.now(), canvas = null, limitFrames = 600) {
      for (let waited = 0; !drawnSince(since, canvas); waited++) {
        if (waited > limitFrames) throw new Error(`no canvas drew a frame in ${limitFrames} animation frames`)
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
