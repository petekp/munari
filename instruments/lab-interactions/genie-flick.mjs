// Genie's burst drags for gate:lab-interactions: a fast flick up from a dock
// tile restores its window, and a fast pull down on a titlebar docks it.
//
// Chrome hands moves sent faster than a frame to one pointermove, with each
// sample in getCoalescedEvents(). A drag claims once the hand has travelled
// CLAIM_PX, and the claim measured the hand's travel from the merged event,
// the release point. The flick then read as no travel and sprang back to the
// dock, 3 times of 3 (m2, 2026-12-17). Each case sends the press, four moves
// 60 px apart and the release without waiting, and requires that the page
// merged the moves, since a case whose moves arrived one at a time never
// exercises the claim.

import { centre, docked, lampSelector, onDesk } from './genie-page.mjs'

export const GENIE_BURST_DRAGS = 'genie burst drags'

const WIN = 'quadrato'
const STEP_PX = 60
const STEPS = 4

const settled = (page, check) =>
  page.waitForFunction(check, { timeout: 4000, polling: 'raf' }, WIN).then(() => true, () => false)

// Sends the whole drag at once and returns how many pointermoves the page
// received with the button down.
async function burst(page, from, dy) {
  await page.mouse.move(from.x, from.y)
  await page.evaluate(() => {
    if (window.__burstMoves === undefined) window.addEventListener('pointermove', (e) => { if (e.buttons !== 0) window.__burstMoves++ }, true)
    window.__burstMoves = 0
  })
  const cdp = await page.createCDPSession()
  const send = (type, y) => cdp.send('Input.dispatchMouseEvent', { type, x: from.x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 })
  const sent = [send('mousePressed', from.y)]
  for (let i = 1; i <= STEPS; i++) sent.push(send('mouseMoved', from.y + Math.sign(dy) * STEP_PX * i))
  sent.push(send('mouseReleased', from.y + Math.sign(dy) * STEP_PX * STEPS))
  await Promise.all(sent)
  await cdp.detach()
  return page.evaluate(() => window.__burstMoves)
}

export async function checkBurstDrags(ctx) {
  const { problems } = ctx
  await ctx.go('genie', { viewport: { width: 1200, height: 820, deviceScaleFactor: 1 } })
  const { page } = ctx
  const ready = await page.waitForFunction(() => ['ready', 'off'].includes(document.querySelector('.gen-page')?.dataset.geniePrewarm), { timeout: 30_000 }).then(() => true, () => false)
  if (!ready) return problems.push('genie never finished building its pipelines, so its burst drags were not checked')
  const lamp = await centre(page, lampSelector(WIN))
  await page.mouse.click(lamp.x, lamp.y)
  if (!(await settled(page, docked))) return problems.push(`genie: ${WIN} did not dock from its lamp, so its burst drags were not checked`)

  const tileMoves = await burst(page, await centre(page, `.gen-tile[data-win="${WIN}"]`), -1)
  if (tileMoves !== 1) return problems.push(`genie: a burst flick from ${WIN}'s tile reached the page as ${tileMoves} pointermoves, not 1 merged move, so the claim was not checked`)
  if (!(await settled(page, onDesk))) {
    problems.push(`genie: a burst flick up from ${WIN}'s dock tile sprang back to the dock`)
    // Restored by a click, so the titlebar half still runs.
    const tile = await centre(page, `.gen-tile[data-win="${WIN}"]`)
    await page.mouse.click(tile.x, tile.y)
    if (!(await settled(page, onDesk))) return problems.push(`genie: ${WIN} did not restore from a click on its tile, so its titlebar burst was not checked`)
  }

  const barMoves = await burst(page, await centre(page, `.gen-slot[data-win="${WIN}"] .gen-title`), 1)
  if (barMoves !== 1) return problems.push(`genie: a burst pull on ${WIN}'s titlebar reached the page as ${barMoves} pointermoves, not 1 merged move, so the claim was not checked`)
  if (!(await settled(page, docked))) problems.push(`genie: a burst pull down on ${WIN}'s titlebar did not dock it`)
}
