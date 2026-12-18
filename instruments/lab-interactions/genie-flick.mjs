// Genie's burst drags for gate:lab-interactions: a fast flick up from a dock
// tile restores its window, and a fast pull down on a titlebar docks it.
//
// Chrome holds the moves that reach a busy page and hands them over as one
// pointermove, with each sample in getCoalescedEvents(). A drag claims once
// the hand has travelled CLAIM_PX, and the claim measured the hand's travel
// from the merged event, the release point. The flick then read as no
// travel and sprang back to the dock, 3 times of 3 (m2, 2026-12-17).
//
// How many pointermoves a burst sent freely becomes depends on the machine:
// one on the M2, two on CI's runner (2026-12-17). So each case sends its
// press, four moves 60 px apart and its release while the page runs a long
// task, as a flick during a slow frame does. Chrome holds the moves until
// the task ends, and the claim must take hold at the first sample past
// CLAIM_PX, not at the release. The verdict reads only where the window
// ends, so a correct claim passes for any split.

import { centre, docked, lampSelector, onDesk } from './genie-page.mjs'

export const GENIE_BURST_DRAGS = 'genie burst drags'

const WIN = 'quadrato'
const STEP_PX = 60
const STEPS = 4
// Far longer than the burst takes to reach the page: its events carried
// timestamps within 1 ms of each other on the M2 (2026-12-17).
const LONG_TASK_MS = 400

const settled = (page, check) =>
  page.waitForFunction(check, { timeout: 4000, polling: 'raf' }, WIN).then(() => true, () => false)

// Sends the whole drag during a long task and describes how the page
// received it, for the failure message.
async function burst(page, from, dy) {
  await page.mouse.move(from.x, from.y)
  await page.evaluate(() => {
    if (window.__burstDelivery === undefined) {
      window.addEventListener('pointermove', (e) => {
        if (e.buttons !== 0) window.__burstDelivery.push(e.getCoalescedEvents().length)
      }, true)
    }
    window.__burstDelivery = []
  })
  const cdp = await page.createCDPSession()
  const longTask = cdp.send('Runtime.evaluate', { expression: `{ const end = performance.now() + ${LONG_TASK_MS}; while (performance.now() < end); }` })
  const send = (type, y) => cdp.send('Input.dispatchMouseEvent', { type, x: from.x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 })
  const sent = [send('mousePressed', from.y)]
  for (let i = 1; i <= STEPS; i++) sent.push(send('mouseMoved', from.y + Math.sign(dy) * STEP_PX * i))
  sent.push(send('mouseReleased', from.y + Math.sign(dy) * STEP_PX * STEPS))
  await Promise.all([longTask, ...sent])
  await cdp.detach()
  const delivery = await page.evaluate(() => window.__burstDelivery)
  return `${delivery.length} pointermove(s) carrying ${delivery.join(', ')} sample(s)`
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

  const flick = await burst(page, await centre(page, `.gen-tile[data-win="${WIN}"]`), -1)
  if (!(await settled(page, onDesk))) {
    problems.push(`genie: a burst flick up from ${WIN}'s dock tile sprang back to the dock (${flick})`)
    // Restored by a click, so the titlebar half still runs.
    const tile = await centre(page, `.gen-tile[data-win="${WIN}"]`)
    await page.mouse.click(tile.x, tile.y)
    if (!(await settled(page, onDesk))) return problems.push(`genie: ${WIN} did not restore from a click on its tile, so its titlebar burst was not checked`)
  }

  const pull = await burst(page, await centre(page, `.gen-slot[data-win="${WIN}"] .gen-title`), 1)
  if (!(await settled(page, docked))) problems.push(`genie: a burst pull down on ${WIN}'s titlebar did not dock it (${pull})`)
}
