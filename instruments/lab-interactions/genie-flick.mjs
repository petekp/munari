// Genie's burst drags for gate:lab-interactions: a fast flick up from a dock
// tile restores its window, and a fast pull down on a titlebar docks it. Its
// settle-focus case follows them, below.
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

import { centre, docked, DRAG_STEPS, lampSelector, nextFrame, onDesk } from './genie-page.mjs'

export const GENIE_BURST_DRAGS = 'genie burst drags'
export const GENIE_SETTLE_FOCUS = 'genie settle focus'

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

// ── settle focus ─────

// A flight can end on the side it left, and focus on the window or its tile
// must follow the window there. A restore taken back into the dock left
// focus on the put-away window's wrapper, and a keyboard minimize let go
// with Escape left it on the empty tile Tab skips (M2, 2026-12-20). The case
// drags quadrato up off its tile with the mouse and back down onto it, then
// Tabs to its lamp, grabs the lamp down and lets go with Escape.
const GRAB_PX = 140
// How far the window is toward its dock tile, 1 docked (Genie.tsx writeSlot),
// and the progress below which a drag has taken it, as in genie.mjs.
const dockProgress = (win) => Number(document.querySelector(`.gen-tile[data-win="${win}"]`)?.style.getPropertyValue('--gen-progress') || 1)
const LEFT_DOCK = 0.9

const focusedAt = (win) => {
  const el = document.activeElement
  if (el?.matches(`.gen-tile[data-win="${win}"]`)) return 'tile'
  if (el?.matches(`.gen-slot[data-win="${win}"] .gen-lamp[data-role="minimize"]`)) return 'lamp'
  return el === document.body ? 'body' : `${el?.tagName.toLowerCase()}.${el?.classList[0] ?? ''}`
}

// Far longer than a 0.62 s minimize or a 0.52 s restore (genieTuning.ts).
const SETTLE_MS = 4000
const settledWith = (page, where, focus) => page.waitForFunction(
  `(${where})(${JSON.stringify(WIN)}) && (${focusedAt})(${JSON.stringify(WIN)}) === ${JSON.stringify(focus)}`,
  { timeout: SETTLE_MS, polling: 'raf' },
).then(() => true, () => false)

async function grab(page, from, dy) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let step = 1; step <= DRAG_STEPS; step++) {
    await page.mouse.move(from.x, from.y + (dy * step) / DRAG_STEPS)
    await nextFrame(page)
  }
}

export async function checkSettleFocus(ctx) {
  const { problems } = ctx
  await ctx.go('genie', { viewport: { width: 1200, height: 820, deviceScaleFactor: 1 } })
  const { page } = ctx
  const ready = await page.waitForFunction(() => ['ready', 'off'].includes(document.querySelector('.gen-page')?.dataset.geniePrewarm), { timeout: 30_000 }).then(() => true, () => false)
  if (!ready) return problems.push('genie never finished building its pipelines, so focus at a settle was not checked')
  const lamp = await centre(page, lampSelector(WIN))
  await page.mouse.click(lamp.x, lamp.y)
  if (!(await settled(page, docked))) return problems.push(`genie: ${WIN} did not dock from its lamp, so focus at a settle was not checked`)

  const tile = await centre(page, `.gen-tile[data-win="${WIN}"]`)
  await grab(page, tile, -GRAB_PX)
  const lifted = (await page.evaluate(dockProgress, WIN)) < LEFT_DOCK
  const inFlight = await page.evaluate(focusedAt, WIN)
  for (let step = 1; step <= DRAG_STEPS; step++) {
    await page.mouse.move(tile.x, tile.y - GRAB_PX + (GRAB_PX * step) / DRAG_STEPS)
    await nextFrame(page)
  }
  await page.mouse.up()
  if (!lifted) return problems.push(`genie: a drag up from ${WIN}'s dock tile never took the window, so its return to the dock was not checked`)
  if (inFlight === 'tile') return problems.push(`genie: focus stayed on ${WIN}'s dock tile while its restore was in the air, so its return to the dock was not checked`)
  // The dock markers already read docked while a restore is in the air, and
  // focus moves only at the settle, so the wait is for both together.
  if (!(await settledWith(page, docked, 'tile'))) {
    if (!(await page.evaluate(docked, WIN))) return problems.push(`genie: ${WIN}, dragged back down onto its dock tile, did not settle docked`)
    problems.push(`genie: a restore of ${WIN} dragged back into the dock left focus on ${await page.evaluate(focusedAt, WIN)}, not its dock tile`)
  }

  await page.mouse.click(tile.x, tile.y)
  if (!(await settled(page, onDesk))) return problems.push(`genie: ${WIN} did not restore from a click on its tile, so a minimize let go with Escape was not checked`)
  await page.evaluate(() => document.activeElement?.blur())
  let tabs = 0
  while (tabs < TAB_LIMIT && (await page.evaluate(focusedAt, WIN)) !== 'lamp') { await page.keyboard.press('Tab'); tabs++ }
  if (tabs === TAB_LIMIT) return problems.push(`genie: Tab never reached ${WIN}'s minimize lamp, so a minimize let go with Escape was not checked`)
  await grab(page, await centre(page, lampSelector(WIN)), GRAB_PX)
  const held = await page.evaluate(focusedAt, WIN)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  if (held !== 'tile') return problems.push(`genie: a keyboard-focused minimize of ${WIN} grabbed down by its lamp held focus on ${held}, not its dock tile, so its return was not checked`)
  if (!(await settledWith(page, onDesk, 'lamp'))) {
    if (!(await page.evaluate(onDesk, WIN))) return problems.push(`genie: ${WIN}, grabbed toward the dock and let go with Escape, did not settle on the desk`)
    problems.push(`genie: a keyboard minimize of ${WIN} let go with Escape left focus on ${await page.evaluate(focusedAt, WIN)}, not its minimize lamp`)
  }
}
const TAB_LIMIT = 40
