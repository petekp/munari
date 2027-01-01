// Genie's readied press for gate:lab-interactions: a pull on a window's
// titlebar after a held press lets the page go at once.
//
// The law: a press readies the window's lift, so the canvas's first drawing
// after the claim shows the window. A lift that began at the claim drew
// several times without it, waiting for its copy and its first draw, while the
// finger moved on (iPhone 16 Pro, 2026-12-31).
//
// The case counts the canvas's drawings, because page frames also count the
// wait for a slow GPU. A canvas with two unfinished frames of GPU work draws
// nothing until one finishes (decisions.md #116). On CI's software GPU that
// wait put the swap on the third page frame in 10 of 30 runs. Traced on a Mac
// with software drawing, the swap was still the first drawing (2027-01-01).
//
// It holds the press for HOLD_FRAMES first, which is far longer than the
// capture and the first draw need, so it says nothing about a press that turns
// into a drag sooner. A pull up from a dock tile is not checked: the page shows
// no window there, so nothing marks the swap.

import { centre, docked, nextFrame, onDesk, openGenie } from './genie-page.mjs'

export const GENIE_READIED_PRESS = 'genie readied press'

const WIN = 'quadrato'
const HOLD_FRAMES = 40
const CLAIM_TRAVEL_PX = 12
const CARRY_STEPS = 10
// A wait in which the canvas draws nothing shows only in page frames. A readied
// press took at most 3 in 30 runs on CI's software GPU, and at most 5 with the
// page slowed 4 times as well (2027-01-01). The limit is twice that.
const MOST_PAGE_FRAMES = 10
const WATCHED_FRAMES = 120
const SETTLE_MS = 6000

// Counts the canvas's drawings and the page's frames from the pointermove that
// claims the window to the swap. The timeline's time stands still within a
// frame, so a frame that takes the canvas's texture twice is one drawing.
const watchSwap = (page) => page.evaluate((win, claimPx, watched) => {
  const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
  const swap = { drawings: 0, frames: 0, claimed: false, swapped: false }
  window.__genieSwap = swap
  const watching = () => swap.claimed && !swap.swapped
  const takeTexture = GPUCanvasContext.prototype.getCurrentTexture
  let drawnAt = null
  GPUCanvasContext.prototype.getCurrentTexture = function (...args) {
    const now = document.timeline.currentTime
    if (watching() && now !== drawnAt) {
      swap.drawings++
      drawnAt = now
    }
    return takeTexture.apply(this, args)
  }
  // Runs in the microtask after the frame callback that swapped, so that frame's drawing is counted.
  new MutationObserver(() => { if (swap.claimed && slot.dataset.away === 'true') swap.swapped = true }).observe(slot, { attributes: true, attributeFilter: ['data-away'] })
  let downY = null
  addEventListener('pointerdown', (e) => { downY = e.clientY }, { capture: true, once: true })
  const onMove = (e) => {
    if (downY === null || e.clientY - downY < claimPx) return
    removeEventListener('pointermove', onMove, true)
    swap.claimed = true
    const count = () => {
      if (swap.swapped || swap.frames >= watched) return
      swap.frames++
      requestAnimationFrame(count)
    }
    requestAnimationFrame(count)
  }
  addEventListener('pointermove', onMove, true)
}, WIN, CLAIM_TRAVEL_PX, WATCHED_FRAMES)

function swapProblem({ claimed, swapped, drawings, frames }) {
  const pulled = `genie: ${WIN}, pulled down after a held press,`
  if (!claimed) return `genie: no pointermove claimed ${WIN}, so its swap was not checked`
  if (!swapped) return `${pulled} was still on the page ${frames} frames later`
  if (drawings === 0) return `${pulled} left the page, but no drawing of the canvas was seen, so its swap was not checked`
  if (drawings > 1) return `${pulled} left the page at the canvas's drawing ${drawings}, not at its first`
  if (frames > MOST_PAGE_FRAMES) return `${pulled} took ${frames} frames to leave the page, not at most ${MOST_PAGE_FRAMES}`
  return null
}

export async function checkReadiedPress(ctx) {
  if (!(await openGenie(ctx, { width: 1200, height: 820 }))) return
  const { page, problems } = ctx
  const bar = await centre(page, `.gen-slot[data-win="${WIN}"] .gen-title`)
  const tile = await centre(page, `.gen-tile[data-win="${WIN}"]`)
  const claimY = bar.y + CLAIM_TRAVEL_PX
  await watchSwap(page)
  await page.mouse.move(bar.x, bar.y)
  await page.mouse.down()
  // fixed-wait: the finger stays down this long, and the page reports nothing when the lift is ready.
  for (let frame = 0; frame < HOLD_FRAMES; frame++) await nextFrame(page)
  if (!(await page.evaluate(onDesk, WIN))) problems.push(`genie: ${WIN} left the desk under a press that had not moved`)
  await page.mouse.move(bar.x, claimY)
  await page.waitForFunction((watched) => window.__genieSwap.swapped || window.__genieSwap.frames >= watched, { timeout: SETTLE_MS, polling: 'raf' }, WATCHED_FRAMES).catch(() => {})
  const swap = await page.evaluate(() => window.__genieSwap)
  for (let step = 1; step <= CARRY_STEPS; step++) {
    await page.mouse.move(bar.x, claimY + ((tile.y - claimY) * step) / CARRY_STEPS)
    // fixed-wait: a hand moves once a frame.
    await nextFrame(page)
  }
  await page.mouse.up()
  const problem = swapProblem(swap)
  if (problem) problems.push(problem)
  const landed = await page.waitForFunction(docked, { timeout: SETTLE_MS, polling: 'raf' }, WIN).then(() => true, () => false)
  if (!landed) problems.push(`genie: ${WIN}, pulled down onto its dock tile after a held press, did not dock`)
}
