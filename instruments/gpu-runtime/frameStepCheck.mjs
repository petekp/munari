// Frame step check — a frame the loop asked for advances the canvas clock by
// the real time since the previous frame, and the first frame after an idle
// gap by at most one 30 Hz frame, on both bindings (decisions.md #114).
//
// The fault, measured 2026-12-11 on m2: every frame was capped at 33.3 ms, so
// with frames 241 ms apart a 400 ms animation took 3.1 s. The
// opposite fault, an uncapped first frame after idle, jumps every animation by
// the whole idle gap. `frameStepFixture.tsx` holds the page; this module
// serves it from the lab server and scores it. `run.mjs` owns the browser.

import assert from 'node:assert/strict'
import { fixturePagePlugin } from './helpers.mjs'

export const frameStepFixturePlugin = fixturePagePlugin('gpu-runtime-frame-step', { '/__frame-step.html': 'frameStepFixture.tsx' })

const IDLE_RESUME_STEP_MS = 1000 / 30
// A scheduled frame steps by its interval up to this ceiling (decisions.md
// #114). On a loaded runner the busy frames can come further apart than that.
const FRAME_STEP_CEILING_MS = 100
// Frames of the busy loop scored after its first. Each blocks for 70 ms, so
// the old cap would have shortened every one of them by more than 30 ms.
const BUSY_FRAMES = 6
// The step and the recorded interval are read at different points of the same
// frames; the gap between those points varies by a few ms on SwiftShader.
const STEP_TOLERANCE_MS = 8
const IDLE_GAP_MS = 1500

/** Scheduled frames step by their real interval up to 100 ms; a frame after an idle gap steps by at most 33.3 ms. */
export async function checkFrameStep(browser, baseUrl) {
  const results = {}
  for (const binding of ['gpu', 'three']) {
    const page = await browser.newPage()
    await page.setViewport({ width: 800, height: 600, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
    })
    try {
      await page.goto(`${baseUrl}/__frame-step.html?binding=${binding}`, { waitUntil: 'load' })
      await page.waitForFunction(() => window.frameStepProof?.ready && window.frameStepProof.presentations.at(-1) === 'scene', { timeout: 20_000 })
      await page.evaluate((gapMs) => new Promise((resolve) => setTimeout(resolve, gapMs)), 500)

      const busy = await page.evaluate((count) => new Promise((resolve) => {
        const proof = window.frameStepProof
        const start = proof.frames.length
        proof.busy = true
        proof.wake()
        const poll = () => {
          if (proof.frames.length - start > count) {
            proof.busy = false
            resolve(proof.frames.slice(start + 1, start + 1 + count + 1))
          } else setTimeout(poll, 20)
        }
        poll()
      }), BUSY_FRAMES)
      const steps = busy.slice(1).map((frame, index) => ({ dtMs: frame.dtMs, intervalMs: frame.atMs - busy[index].atMs }))
      for (const step of steps) {
        assert.ok(step.intervalMs > IDLE_RESUME_STEP_MS + STEP_TOLERANCE_MS, `${binding}: the busy loop ran too fast to tell a capped step from a real one: ${JSON.stringify(steps)}`)
        const expectedMs = Math.min(step.intervalMs, FRAME_STEP_CEILING_MS)
        assert.ok(Math.abs(step.dtMs - expectedMs) <= STEP_TOLERANCE_MS, `${binding}: a scheduled frame stepped ${step.dtMs.toFixed(1)} ms after ${step.intervalMs.toFixed(1)} ms: ${JSON.stringify(steps)}`)
      }

      const resumed = await page.evaluate((gapMs) => new Promise((resolve) => {
        const proof = window.frameStepProof
        setTimeout(() => {
          const start = proof.frames.length
          proof.wake()
          const poll = () => (proof.frames.length > start ? resolve(proof.frames[start]) : setTimeout(poll, 20))
          poll()
        }, gapMs)
      }), IDLE_GAP_MS)
      assert.ok(resumed.dtMs > 0 && resumed.dtMs <= IDLE_RESUME_STEP_MS + 0.01, `${binding}: the first frame after ${IDLE_GAP_MS} ms idle stepped ${resumed.dtMs.toFixed(1)} ms`)
      assert.deepEqual(errors, [], `${binding} frame step errors: ${errors.join('; ')}`)
      results[binding] = { steps, resumedDtMs: resumed.dtMs }
    } finally {
      await page.close()
    }
  }
  return results
}
