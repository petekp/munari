// Frame pacing check — a canvas keeps at most two frames of GPU work queued,
// however slowly the GPU finishes them, on both bindings (decisions.md #116).
//
// The fault, measured 2026-12-11 on m2's SwiftShader: the canvas asked for a
// frame every display refresh whatever the GPU's progress. Veil queued up to
// 14 frames that took the GPU up to 3.6 s to run, and the page's main thread
// stalled until the queue drained. The three.js canvas let R3F submit a frame
// on every refresh: the logo scene had up to 109 submissions unfinished, and
// on SwiftShader's GL the crystal scene kept four frames unfinished.
//
// The page makes its GPU look slow: every `onSubmittedWorkDone` resolves, and
// every WebGL fence reads signalled, SLOW_GPU_MS after the GPU finishes. Those
// are the only completion signals a page has. A real GPU this slow is measured
// in decisions.md #116; this check fails on an unpaced loop on any adapter,
// fast or slow. Each frame asks for the next while it draws, so a limit checked
// only when a frame is asked for fails too: it sees the count from before that
// frame's submission. The three.js canvas runs once on WebGPU and once on
// WebGL, with `navigator.gpu` hidden. A page cannot count WebGL work without
// fences of its own, so on WebGL the check bounds the frames drawn instead: a
// frame starts only once the frame two before it reads finished, so at most
// two frames draw per SLOW_GPU_MS.
// `frameStepFixture.tsx` holds the page; this module scores it.

import assert from 'node:assert/strict'

const SLOW_GPU_MS = 150
const DRAWING_MS = 1500
const MAX_FRAMES_IN_FLIGHT = 2
// Frames that show the loop drew again after it waited for the GPU. The count
// a run reaches also depends on the adapter's own speed, which on a software
// adapter can match SLOW_GPU_MS, so the check asks only that drawing resumed.
const RESUMED_FRAMES = 2 * MAX_FRAMES_IN_FLIGHT
const MAX_PACED_FRAMES = MAX_FRAMES_IN_FLIGHT * (Math.ceil(DRAWING_MS / SLOW_GPU_MS) + 1)

function slowGpu() {
  const queue = GPUQueue.prototype
  const workDone = queue.onSubmittedWorkDone
  const submit = queue.submit
  const pacing = { slowMs: 0, outstanding: 0, maxOutstanding: 0 }
  Object.assign(window, { framePacing: pacing })
  queue.onSubmittedWorkDone = function () {
    const slowMs = pacing.slowMs
    return workDone.call(this).then(() => (slowMs > 0 ? new Promise((resolve) => setTimeout(resolve, slowMs)) : undefined))
  }
  queue.submit = function (buffers) {
    const submitted = submit.call(this, buffers)
    pacing.outstanding += 1
    pacing.maxOutstanding = Math.max(pacing.maxOutstanding, pacing.outstanding)
    void this.onSubmittedWorkDone().then(() => { pacing.outstanding -= 1 })
    return submitted
  }
}

function slowGl() {
  delete Navigator.prototype.gpu
  const pacing = { slowMs: 0, contexts: [] }
  Object.assign(window, { framePacing: pacing })
  const getContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const context = getContext.call(this, kind, ...rest)
    if (context && !pacing.contexts.includes(kind)) pacing.contexts.push(kind)
    return context
  }
  const finishedAt = new WeakMap()
  const status = WebGL2RenderingContext.prototype.getSyncParameter
  WebGL2RenderingContext.prototype.getSyncParameter = function (sync, name) {
    const value = status.call(this, sync, name)
    if (name !== this.SYNC_STATUS || value !== this.SIGNALED || pacing.slowMs === 0) return value
    if (!finishedAt.has(sync)) finishedAt.set(sync, performance.now())
    return performance.now() - finishedAt.get(sync) >= pacing.slowMs ? value : this.UNSIGNALED
  }
}

const BINDINGS = [
  { name: 'gpu', page: 'gpu', slow: slowGpu },
  { name: 'three', page: 'three', slow: slowGpu },
  { name: 'three on WebGL', page: 'three', slow: slowGl },
]

/** A canvas drawing every frame on a slow GPU keeps at most two frames queued and keeps drawing, on both bindings and on WebGL. */
export async function checkFramePacing(browser, baseUrl) {
  const results = {}
  for (const binding of BINDINGS) results[binding.name] = await checkBinding(browser, baseUrl, binding)
  return results
}

async function checkBinding(browser, baseUrl, { name: binding, page: fixture, slow }) {
  const page = await browser.newPage()
  await page.setViewport({ width: 800, height: 600, deviceScaleFactor: 1 })
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  try {
    await page.evaluateOnNewDocument(slow)
    await page.goto(`${baseUrl}/__frame-step.html?binding=${fixture}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.frameStepProof?.ready && window.frameStepProof.presentations.at(-1) === 'scene', { timeout: 20_000 })
    const run = await page.evaluate((slowMs, drawingMs) => new Promise((resolve) => {
      const proof = window.frameStepProof
      const pacing = window.framePacing
      pacing.slowMs = slowMs
      if ('outstanding' in pacing) pacing.maxOutstanding = pacing.outstanding
      const start = proof.frames.length
      proof.drawing = true
      proof.wake()
      setTimeout(() => {
        proof.drawing = false
        resolve({ frames: proof.frames.length - start, maxOutstanding: pacing.maxOutstanding ?? null, contexts: pacing.contexts ?? null })
      }, drawingMs)
    }), SLOW_GPU_MS, DRAWING_MS)
    assert.ok(run.frames >= RESUMED_FRAMES, `${binding}: the canvas drew ${run.frames} frames in ${DRAWING_MS} ms on a GPU that finishes each ${SLOW_GPU_MS} ms late`)
    if (slow === slowGl) {
      assert.ok(run.contexts.includes('webgl2') && !run.contexts.includes('webgpu'), `${binding}: the page made ${JSON.stringify(run.contexts)} contexts, so the canvas did not draw with WebGL2`)
      assert.ok(run.frames <= MAX_PACED_FRAMES, `${binding}: the canvas drew ${run.frames} frames in ${DRAWING_MS} ms on a GPU that finishes each ${SLOW_GPU_MS} ms late, more than the ${MAX_PACED_FRAMES} two queued frames allow`)
    } else {
      assert.ok(run.maxOutstanding <= MAX_FRAMES_IN_FLIGHT, `${binding}: the canvas queued ${run.maxOutstanding} frames of GPU work on a GPU that finishes each ${SLOW_GPU_MS} ms late`)
    }
    assert.deepEqual(errors, [], `${binding}: frame pacing errors: ${errors.join('; ')}`)
    return run
  } finally {
    await page.close()
  }
}
