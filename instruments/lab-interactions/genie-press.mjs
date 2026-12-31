// Genie's readied press for gate:lab-interactions: a pull on a window's
// titlebar after a held press lets the page go at once.
//
// A press readies the window's lift, so the claim has only the swap left. When
// the lift began at the claim, the page kept the window for several more
// frames while the finger moved on (iPhone 16 Pro, 2026-12-31).
//
// The case counts page frames, not milliseconds, so a slow runner reads the
// same as a fast one. It holds the press for HOLD_FRAMES first, which is far
// longer than the capture and the first draw need, so it says nothing about a
// press that turns into a drag sooner. A pull up from a dock tile is not
// checked: the page shows no window there, so nothing marks the swap.

import { centre, docked, nextFrame, onDesk, openGenie } from './genie-page.mjs'

export const GENIE_READIED_PRESS = 'genie readied press'

const WIN = 'quadrato'
const HOLD_FRAMES = 40
const CLAIM_TRAVEL_PX = 12
const CARRY_STEPS = 10
const FRAMES_TO_SWAP = 2
const WATCHED_FRAMES = 120
const SETTLE_MS = 6000

// Counts the frames from the pointermove that claims the window to the one that finds it off the page.
const watchSwap = (page) => page.evaluate((win, claimPx, watched) => {
  const slot = document.querySelector(`.gen-slot[data-win="${win}"]`)
  const swap = { frames: 0, claimed: false, swapped: false }
  window.__genieSwap = swap
  let downY = null
  addEventListener('pointerdown', (e) => { downY = e.clientY }, { capture: true, once: true })
  const onMove = (e) => {
    if (downY === null || e.clientY - downY < claimPx) return
    removeEventListener('pointermove', onMove, true)
    swap.claimed = true
    const count = () => {
      swap.frames++
      swap.swapped = slot.dataset.away === 'true'
      if (!swap.swapped && swap.frames < watched) requestAnimationFrame(count)
    }
    requestAnimationFrame(count)
  }
  addEventListener('pointermove', onMove, true)
}, WIN, CLAIM_TRAVEL_PX, WATCHED_FRAMES)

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
  if (!swap.claimed) problems.push(`genie: no pointermove claimed ${WIN}, so its swap was not checked`)
  else if (!swap.swapped || swap.frames > FRAMES_TO_SWAP) problems.push(`genie: ${WIN}, pulled down after a held press, took ${swap.frames} frames to leave the page, not at most ${FRAMES_TO_SWAP}`)
  const landed = await page.waitForFunction(docked, { timeout: SETTLE_MS, polling: 'raf' }, WIN).then(() => true, () => false)
  if (!landed) problems.push(`genie: ${WIN}, pulled down onto its dock tile after a held press, did not dock`)
}
