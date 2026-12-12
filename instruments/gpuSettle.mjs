// Canvas settle — waits for a demand-driven GPU canvas to stop drawing, then
// asserts it stays idle.
//
// The law: the settle budget is counted on the canvas's own clock, the
// `elapsedMs` that `getGpuHostStats` reports. Each drawn frame advances it by
// that frame's `dtMs`, the time since the previous frame up to 100 ms
// (decisions.md #114), and every `onFrame` animation steps by that same
// `dtMs`. An animation that needs 400 ms of canvas time takes 400 ms down to
// 10 frames a second and 2 s on a renderer that draws two frames a second.
// Only a loop that keeps drawing exhausts the canvas budget, at any frame
// rate: a 6000 ms budget lasts at most 60 frames. A settled canvas also has
// no frame pending: a /gpu canvas holds a frame it asked for until the GPU
// finishes earlier ones (decisions.md #116), so its render count can hold
// still while it is not idle. Wall time bounds only a canvas that stops
// drawing, counted from its last frame.
// No ceiling counts the whole wait, so a slow renderer that keeps drawing
// cannot fail on time alone. A gate's wait for something a canvas's
// animation produces, such as a landing or a slot that hides, follows the
// same rule through waitForCanvasCondition: a slow renderer takes longer on
// the wall clock to draw the same animation.
//
// The faults: on 2026-12-10, gate:gpu-wave3 failed CI run 48615563898 with
// "Selection cleared did not settle within 6000ms (renders 36 -> 38)". That
// rule counted wall-clock ms. Selection's fade-out draws 13 to 15 frames,
// about 430 ms of canvas clock. On m2's SwiftShader under CPU load, those
// frames took 5.8 to 9.9 s. The wall-clock rule failed 3 of 4 such runs with
// the same message, and the canvas-clock rule passed the 4 runs paired with
// them. On 2026-12-11, CI run 48715321792 failed "Veil initial did not settle
// within 30000 ms wall (renders 11 -> 14, 14 frames, 258 ms canvas clock,
// 30142 ms wall)" against a 30 s ceiling on the whole wait. The steps before
// it took as long as in the passing rerun. Its 14 frames in 258 ms of canvas
// clock match the GPU queue stall that decisions.md #116 measures, though
// that stall held the main thread for at most 3.3 s on m2. On 2026-12-12,
// gate:gpu clicked fisheye row 10 for row 9 (CI runs 48987426774 and
// 48993530741): it set the lens's focus and waited for no work claims, but
// the focus spring claims frames only once its first frame runs, so the wait
// returned before the lens moved in 39 of 40 runner trials. A wait that
// follows a request goes through untilFrameAfter, which waits for a frame
// drawn after the request with no frame pending.
//
// Ownership: this module owns the settle rule. Each gate owns how it reads
// its canvas's stats and how long its scenes may animate.

import assert from 'node:assert/strict'

const SAMPLE_MS = 200
// A canvas that draws no frame for this long has stalled. The whole wait had
// a 30 s wall ceiling before, so a canvas that never draws fails no later
// than it did. With at most two frames of GPU work queued (decisions.md #116),
// 25 gate:gpu-wave3 runs on m2's SwiftShader under CPU load had a longest gap
// of 8.8 s in 24 runs and 14.6 s in one that ended at a load average of 22.5.
// Each gap runs to the read that saw the next frame and includes the wait for
// a new canvas's first frame.
const STALL_MS = 30_000
// What a page reports before its stats hook is installed.
const UNMOUNTED = { renderCount: 0, workClaims: 0, elapsedMs: 0, framePending: false }
const NO_ANSWER = Symbol('no answer')

function wallDeadline(ms) {
  let timer
  const promise = new Promise((resolve) => {
    timer = setTimeout(resolve, Math.max(0, ms))
  })
  return { promise, cancel: () => clearTimeout(timer) }
}

const SETTLING = { before: 'before it settled', within: 'did not settle within' }
const CONDITION = { before: 'before its condition held', within: 'did not meet its condition within' }

// One loop serves both waits: each reads the canvas between pauses and fails
// the same two ways, a canvas clock past budgetMs or no frame for STALL_MS.
// `reached` sees the sample before the last pause, null on the first read,
// and the sample taken before `request` ran. The first read and the request
// run under the same stall ceiling as every later read.
async function watchCanvas({ read: readStats, request, reached, pause, now, deadline, label, budgetMs, waiting }) {
  const wallStart = now()
  let lastFrameSeen = wallStart
  const answered = async (step) => {
    const stall = deadline(lastFrameSeen + STALL_MS - now())
    try {
      const result = await Promise.race([step, stall.promise.then(() => NO_ANSWER)])
      assert.ok(result !== NO_ANSWER, `${label} drew no frame for ${Math.round(now() - lastFrameSeen)} ms ${waiting.before} (the page did not answer)`)
      return result
    } finally {
      stall.cancel()
    }
  }
  const read = async () => (await answered(readStats())) ?? UNMOUNTED
  const first = await read()
  if (request) await answered(request())
  let lastRenderCount = first.renderCount
  let longestGapMs = 0
  let r0 = null
  let r1 = first
  for (;;) {
    const t = now()
    const gapMs = Math.round(t - lastFrameSeen)
    longestGapMs = Math.max(longestGapMs, gapMs)
    if (r1.renderCount !== lastRenderCount) {
      lastRenderCount = r1.renderCount
      lastFrameSeen = t
    }
    const evidence = {
      renders: r1.renderCount - first.renderCount,
      canvasMs: Math.round(r1.elapsedMs - first.elapsedMs),
      wallMs: Math.round(t - wallStart),
      longestGapMs,
    }
    const value = await answered(reached(r0, r1, first))
    if (value) return { evidence, value }
    const said = `renders ${(r0 ?? r1).renderCount} -> ${r1.renderCount}, ${r1.workClaims} work claims${r1.framePending ? ', a frame pending' : ''}, ${evidence.renders} frames, ${evidence.canvasMs} ms canvas clock, ${evidence.wallMs} ms wall`
    assert.ok(evidence.canvasMs <= budgetMs, `${label} ${waiting.within} ${budgetMs} ms of canvas clock (${said})`)
    assert.ok(gapMs <= STALL_MS, `${label} drew no frame for ${gapMs} ms ${waiting.before} (${said})`)
    await answered(pause())
    r0 = r1
    r1 = await read()
  }
}

/**
 * Samples `read()` until two samples one `pause()` apart show the same
 * nonzero render count, and the second shows no work claims and no frame
 * pending. Given `request`, an async function, it records the render count,
 * runs the request, and also needs a frame drawn after it: a request whose
 * first frame is scheduled later than one pause still reads as settled
 * before that frame. Throws when the canvas clock advances past `budgetMs`
 * first, or when the stall ceiling passes between two frames, including
 * while the page does not answer a read or the request.
 */
export function settleCanvas({ read, request, pause, now = Date.now, deadline = wallDeadline, label, budgetMs }) {
  const reached = async (r0, r1, before) =>
    r0 !== null &&
    r1.renderCount > 0 && r1.renderCount === r0.renderCount && r1.workClaims === 0 && !r1.framePending &&
    (!request || r1.renderCount > before.renderCount)
  return watchCanvas({ read, request, reached, pause, now, deadline, label, budgetMs, waiting: SETTLING }).then(({ evidence }) => evidence)
}

/**
 * Records the render count, runs `request()`, then samples `read()` until a
 * sample shows a frame drawn after the request and no frame pending, and
 * `check()` resolves a truthy value. Returns that value beside the evidence.
 * Fails as untilCanvas does, so a request that draws no frame fails at the
 * stall ceiling.
 */
export async function untilFrameAfter({ read, request, check, pause, now = Date.now, deadline = wallDeadline, label, budgetMs }) {
  const reached = async (_, r1, before) => r1.renderCount > before.renderCount && !r1.framePending && check()
  const { evidence, value } = await watchCanvas({ read, request, reached, pause, now, deadline, label, budgetMs, waiting: CONDITION })
  return { ...evidence, value }
}

/**
 * Samples `read()` until `check()` resolves a truthy value, and returns it
 * beside the evidence. Throws when the canvas
 * clock advances past `budgetMs` first, or when the stall ceiling passes
 * between two frames, including while the page does not answer.
 */
export function untilCanvas({ read, check, pause, now = Date.now, deadline = wallDeadline, label, budgetMs }) {
  return watchCanvas({ read, reached: () => check(), pause, now, deadline, label, budgetMs, waiting: CONDITION }).then(({ evidence, value }) => ({ ...evidence, value }))
}

const pageFrames = (page) => async () => {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await new Promise((r) => setTimeout(r, SAMPLE_MS))
}

// A condition is checked every frame, as waitForFunction polls, so a wait
// whose condition already holds returns at once.
const pageFrame = (page) => () => page.evaluate(() => new Promise((r) => requestAnimationFrame(r)))

/**
 * Waits for the page's canvas to settle within `budgetMs` of its own clock.
 * A settle that follows something that schedules frames passes it as
 * `request`, so the settle needs a frame drawn after it (see settleCanvas).
 */
export async function waitForCanvasSettle(page, readStats, label, budgetMs, { request } = {}) {
  await page.evaluate(() => document.fonts.ready)
  return settleCanvas({
    read: readStats,
    request,
    pause: pageFrames(page),
    label,
    budgetMs,
  })
}

/**
 * Waits until `condition`, a page function called with `args`, returns a
 * truthy value, for as long as the canvas keeps drawing, and returns that
 * value as `value` beside the evidence. A wait for something the
 * canvas's animation produces belongs here rather than in a wall-clock
 * timeout: a slow renderer takes longer on the wall clock to draw the same
 * animation (decisions.md #116). Fails when the canvas clock passes
 * `budgetMs` or the canvas draws no frame for the stall ceiling.
 */
export function waitForCanvasCondition(page, readStats, label, condition, { args = [], budgetMs = 6000 } = {}) {
  return untilCanvas({
    read: readStats,
    check: () => page.evaluate(condition, ...args),
    pause: pageFrame(page),
    label,
    budgetMs,
  })
}

/**
 * Runs `request`, an async function, then waits for a frame the canvas drew
 * after it, no frame pending, and `condition`, a page function called with
 * `args`. A wait that follows something that schedules frames, such as a
 * state change, a click that starts motion, a resize or a lift, belongs here:
 * until the request's first frame draws, the canvas still reports the state
 * from before the request. Returns the condition's value beside the evidence.
 */
export function waitForCanvasFrameAfter(page, readStats, label, request, condition = () => true, { args = [], budgetMs = 6000 } = {}) {
  return untilFrameAfter({
    read: readStats,
    request,
    check: () => page.evaluate(condition, ...args),
    pause: pageFrame(page),
    label,
    budgetMs,
  })
}

/**
 * Waits for the canvas to settle within `budgetMs` of its own clock, after a
 * frame drawn after `request` when one is given, then asserts no frame is
 * drawn for `idleMs`. Returns the frames drawn in that idle window.
 */
export async function assertCanvasSettles(page, readStats, label, { budgetMs, idleMs, request }) {
  await waitForCanvasSettle(page, readStats, label, budgetMs, { request })
  const s0 = await readStats()
  await new Promise((r) => setTimeout(r, idleMs))
  const s1 = await readStats()
  assert.equal(s1.renderCount, s0.renderCount, `${label} rendered while idle: ${s0.renderCount} -> ${s1.renderCount}`)
  assert.ok(!s1.framePending, `${label} asked for a frame while idle`)
  return s1.renderCount - s0.renderCount
}
