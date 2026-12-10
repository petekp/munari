// Canvas settle — waits for a demand-driven GPU canvas to stop drawing, then
// asserts it stays idle.
//
// The law: the settle budget is counted on the canvas's own clock, the
// `elapsedMs` that `getGpuHostStats` reports. Each drawn frame advances it by
// that frame's `dtMs`, which SurfaceCanvas caps at 33.3 ms, and every
// `onFrame` animation steps by that same `dtMs`. An animation that needs
// 400 ms of canvas time takes 400 ms on a fast renderer and 6 s on one that
// draws two frames a second. Only a loop that keeps drawing exhausts the
// canvas budget, at any frame rate. A wall-clock ceiling still bounds a run
// whose frames stall altogether.
//
// The fault: on 2026-12-10, gate:gpu-wave3 failed CI run 48615563898 with
// "Selection cleared did not settle within 6000ms (renders 36 -> 38)". That
// rule counted wall-clock ms. Selection's fade-out draws 13 to 15 frames,
// about 430 ms of canvas clock. On m2's SwiftShader under CPU load, those
// frames took 5.8 to 9.9 s. The wall-clock rule failed 3 of 4 such runs with
// the same message, and this rule passed the 4 runs paired with them. A fade
// that never advances fails this rule after 6 s on Metal and 12.6 s on
// SwiftShader.
//
// Ownership: this module owns the settle rule. Each gate owns how it reads
// its canvas's stats and how long its scenes may animate.

import assert from 'node:assert/strict'

const SAMPLE_MS = 200
// Past this, frames have stalled, and the canvas clock no longer measures
// anything. gate:gpu-wave3 already waited this long for work claims to end.
// It allows Selection's 15-frame fade nearly 2 s a frame. A failing settle
// still ends inside gate:gpu-wave3's 300 s deadline, so its message names
// the scene.
const WALL_CEILING_MS = 30_000
// What a page reports before its stats hook is installed.
const UNMOUNTED = { renderCount: 0, workClaims: 0, elapsedMs: 0 }

/**
 * Samples `read()` until two samples one `pause()` apart show the same
 * nonzero render count and no work claims. Throws when the canvas clock
 * advances past `budgetMs` first, or when `now()` passes the wall ceiling.
 */
export async function settleCanvas({ read: readStats, pause, now = Date.now, label, budgetMs }) {
  const read = async () => (await readStats()) ?? UNMOUNTED
  const first = await read()
  const wallStart = now()
  let last0 = first
  let last1 = first
  for (;;) {
    const r0 = await read()
    await pause()
    const r1 = await read()
    last0 = r0
    last1 = r1
    const settled = r1.renderCount > 0 && r1.renderCount === r0.renderCount && r1.workClaims === 0
    const evidence = {
      renders: r1.renderCount - first.renderCount,
      canvasMs: Math.round(r1.elapsedMs - first.elapsedMs),
      wallMs: Math.round(now() - wallStart),
    }
    if (settled) return evidence
    const said = `renders ${last0.renderCount} -> ${last1.renderCount}, ${evidence.renders} frames, ${evidence.canvasMs} ms canvas clock, ${evidence.wallMs} ms wall`
    assert.ok(evidence.canvasMs <= budgetMs, `${label} did not settle within ${budgetMs} ms of canvas clock (${said})`)
    assert.ok(evidence.wallMs <= WALL_CEILING_MS, `${label} did not settle within ${WALL_CEILING_MS} ms wall (${said})`)
  }
}

/** Waits for the page's canvas to settle within `budgetMs` of its own clock. */
export async function waitForCanvasSettle(page, readStats, label, budgetMs) {
  await page.evaluate(() => document.fonts.ready)
  return settleCanvas({
    read: readStats,
    pause: async () => {
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      await new Promise((r) => setTimeout(r, SAMPLE_MS))
    },
    label,
    budgetMs,
  })
}

/**
 * Waits for the canvas to settle within `budgetMs` of its own clock, then
 * asserts no frame is drawn for `idleMs`. Returns the frames drawn in that
 * idle window.
 */
export async function assertCanvasSettles(page, readStats, label, { budgetMs, idleMs }) {
  await waitForCanvasSettle(page, readStats, label, budgetMs)
  const s0 = await readStats()
  await new Promise((r) => setTimeout(r, idleMs))
  const s1 = await readStats()
  assert.equal(s1.renderCount, s0.renderCount, `${label} rendered while idle: ${s0.renderCount} -> ${s1.renderCount}`)
  return s1.renderCount - s0.renderCount
}
