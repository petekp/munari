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
// A bound on queued work holds on a page that queued none, so each run must
// also show the observer at work: on WebGPU, submissions and completions held
// back by SLOW_GPU_MS; on WebGL, fence reads held unsignalled.
// `frameStepFixture.tsx` holds the page; this module scores it.

import assert from 'node:assert/strict'
import { failureOf, REPORT_CASES } from '../faultReport.mjs'
import { servedFramePacingFault } from './framePacingFaults.mjs'

const SLOW_GPU_MS = 150
const DRAWING_MS = 1500
const MAX_FRAMES_IN_FLIGHT = 2
// Frames that show the loop drew again after it waited for the GPU. The count
// a run reaches also depends on the adapter's own speed, which on a software
// adapter can match SLOW_GPU_MS, so the check asks only that drawing resumed.
const RESUMED_FRAMES = 2 * MAX_FRAMES_IN_FLIGHT
const MAX_PACED_FRAMES = MAX_FRAMES_IN_FLIGHT * (Math.ceil(DRAWING_MS / SLOW_GPU_MS) + 1)

function slowGpu(fault) {
  const queue = GPUQueue.prototype
  const workDone = queue.onSubmittedWorkDone
  const submit = queue.submit
  const pacing = { slowMs: 0, outstanding: 0, maxOutstanding: 0, submissions: 0, delayed: 0 }
  Object.assign(window, { framePacing: pacing })
  // A queue's latest submission settles once the observer has stopped counting
  // it and every submission before it. A completion the library waits on also
  // waits for that, so the library never sees a frame finish while the
  // observer still counts it queued. A rejected completion, from a lost
  // device, skips the wait.
  // Main run 49545201019 (2026-12-15, CI's SwiftShader) read 3 without this
  // wait; its timing did not reproduce. m2's SwiftShader has two frames queued
  // when the window opens, and without the wait the observer uncounted them a
  // task after the library saw them finish.
  const counted = new WeakMap()
  if (fault !== 'unobserved') queue.onSubmittedWorkDone = function () {
    const slowMs = pacing.slowMs
    const observed = counted.get(this)
    return workDone.call(this).then(() => {
      if (slowMs === 0) return observed
      return new Promise((resolve) => setTimeout(resolve, slowMs)).then(() => observed).then(() => { pacing.delayed += 1 })
    })
  }
  // The observer reads completion through the unwrapped call, so `delayed`
  // counts only the completions page code waited on.
  queue.submit = function (buffers) {
    const submitted = submit.call(this, buffers)
    const slowMs = pacing.slowMs
    pacing.outstanding += 1
    pacing.submissions += 1
    pacing.maxOutstanding = Math.max(pacing.maxOutstanding, pacing.outstanding)
    const uncounted = workDone.call(this).then(() => new Promise((resolve) => setTimeout(resolve, slowMs))).then(() => { pacing.outstanding -= 1 })
    counted.set(this, Promise.all([counted.get(this), uncounted]))
    return submitted
  }
}

function slowGl(fault) {
  delete Navigator.prototype.gpu
  const pacing = { slowMs: 0, contexts: [], delayed: 0 }
  Object.assign(window, { framePacing: pacing })
  const getContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const context = getContext.call(this, kind, ...rest)
    if (context && !pacing.contexts.includes(kind)) pacing.contexts.push(kind)
    return context
  }
  if (fault === 'unobserved') return
  const finishedAt = new WeakMap()
  const status = WebGL2RenderingContext.prototype.getSyncParameter
  WebGL2RenderingContext.prototype.getSyncParameter = function (sync, name) {
    const value = status.call(this, sync, name)
    if (name !== this.SYNC_STATUS || value !== this.SIGNALED || pacing.slowMs === 0) return value
    if (!finishedAt.has(sync)) finishedAt.set(sync, performance.now())
    if (performance.now() - finishedAt.get(sync) >= pacing.slowMs) return value
    pacing.delayed += 1
    return this.UNSIGNALED
  }
}

const BINDINGS = [
  { name: 'gpu', page: 'gpu', slow: slowGpu },
  { name: 'three', page: 'three', slow: slowGpu },
  { name: 'three on WebGL', page: 'three', slow: slowGl },
]

// Every binding runs, so a failure on one does not hide another's.
/** A canvas drawing every frame on a slow GPU keeps at most two frames queued and keeps drawing, on both bindings and on WebGL. */
export async function checkFramePacing(browser, baseUrl) {
  const results = {}
  const cases = []
  for (const binding of BINDINGS) {
    let failure = null
    try {
      results[binding.name] = await checkBinding(browser, baseUrl, binding)
    } catch (error) {
      const message = failureOf(error)
      failure = message.startsWith(`${binding.name}: `) ? message.slice(binding.name.length + 2) : message
    }
    cases.push({ label: `framePacing ${binding.name}`, failure })
  }
  const failures = cases.filter(({ failure }) => failure !== null).map(({ label, failure }) => `${label.slice('framePacing '.length)}: ${failure}`)
  if (failures.length) throw Object.assign(new Error(failures.join('\n')), { [REPORT_CASES]: cases })
  return Object.assign(results, { [REPORT_CASES]: cases })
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
    await page.evaluateOnNewDocument(slow, servedFramePacingFault())
    await page.goto(`${baseUrl}/__frame-step.html?binding=${fixture}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.frameStepProof?.ready && window.frameStepProof.presentations.at(-1) === 'scene', { timeout: 20_000 })
    const run = await page.evaluate((slowMs, drawingMs) => new Promise((resolve) => {
      const proof = window.frameStepProof
      const pacing = window.framePacing
      pacing.slowMs = slowMs
      const queuedAtStart = pacing.outstanding ?? null
      if ('outstanding' in pacing) pacing.maxOutstanding = pacing.outstanding
      const start = proof.frames.length
      const submissionsBefore = pacing.submissions ?? 0
      pacing.delayed = 0
      proof.drawing = true
      proof.wake()
      setTimeout(() => {
        proof.drawing = false
        resolve({
          frames: proof.frames.length - start,
          submissions: (pacing.submissions ?? 0) - submissionsBefore,
          delayed: pacing.delayed,
          maxOutstanding: pacing.maxOutstanding ?? null,
          queuedAtStart,
          contexts: pacing.contexts ?? null,
        })
      }, drawingMs)
    }), SLOW_GPU_MS, DRAWING_MS)
    assert.deepEqual(errors, [], `${binding}: frame pacing errors: ${errors.join('; ')}`)
    assert.ok(run.frames >= RESUMED_FRAMES, `${binding}: the canvas drew ${run.frames} frames in ${DRAWING_MS} ms on a GPU that finishes each ${SLOW_GPU_MS} ms late`)
    assert.ok(run.delayed > 0, `${binding}: the canvas waited on no completion held back by ${SLOW_GPU_MS} ms, so it never saw the GPU as slow`)
    if (slow === slowGl) {
      assert.ok(run.contexts.includes('webgl2') && !run.contexts.includes('webgpu'), `${binding}: the page made ${JSON.stringify(run.contexts)} contexts, so the canvas did not draw with WebGL2`)
      assert.ok(run.frames <= MAX_PACED_FRAMES, `${binding}: the canvas drew ${run.frames} frames in ${DRAWING_MS} ms on a GPU that finishes each ${SLOW_GPU_MS} ms late, more than the ${MAX_PACED_FRAMES} two queued frames allow`)
    } else {
      assert.ok(run.submissions >= RESUMED_FRAMES, `${binding}: ${run.submissions} submissions were observed while the canvas drew ${run.frames} frames`)
      assert.ok(run.maxOutstanding <= MAX_FRAMES_IN_FLIGHT, `${binding}: the canvas queued ${run.maxOutstanding} frames of GPU work on a GPU that finishes each ${SLOW_GPU_MS} ms late: ${JSON.stringify(run)}`)
    }
    return run
  } finally {
    await page.close()
  }
}
