// Flight's Move cases for gate:lab-interactions: Move on a floating card flies
// it home and opens after the landing, a second press cancels, a delete or a
// Tab away keeps the panel shut, and Move waits for a crumpling card to leave.
// Each reads the page's own markers (.l14-*, data-card and window.__flight).

import { waitForFlightBoardAtRest, waitForFloatAtRest } from '../flightBoard.mjs'
import { centerOf } from './flight-aim.mjs'

// Move on a floating card flies the card home, as a release does, and opens
// the panel once it has landed. Each frame samples the plate's altitude. A
// flight takes time and is seen partway down. How many frames it draws is the
// runner's speed: a hosted runner drew 4 during a normal 470 ms flight, and
// this case then asked for 5 (CI run 52102575717, 2026-12-27).
export async function moveFliesHome(ctx) {
  const { go, problems } = ctx
  await go('flight')
  await waitForFlightBoardAtRest(ctx.page)
  const summary = await centerOf(ctx.page, '.l14-card[data-card="c1"] .l14-move summary')
  await ctx.page.click('.l14-card[data-card="c1"] h3')
  if (!await waitForFloatAtRest(ctx.page)) {
    problems.push('flight: a tap did not float c1, so Move on a floating card was not checked')
    return
  }
  await ctx.page.evaluate(() => {
    const samples = []
    window.__moveSamples = samples
    const sample = () => {
      const f = window.__flight?.flights.get('c1')
      const open = Boolean(document.querySelector('.l14-card[data-card="c1"] .l14-move')?.open)
      samples.push({ t: performance.now(), z: f ? f.plate.p.z : null, home: f?.mode === 'home', open })
      if (samples.length < 240 && f) requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
  await ctx.page.mouse.click(summary.x, summary.y)
  const opened = await ctx.page.waitForFunction(() => !window.__flight && document.querySelector('.l14-slot .l14-card[data-card="c1"] .l14-move')?.open, { timeout: 5_000 }).then(() => true, () => false)
  const flight = await ctx.page.evaluate(() => {
    const samples = window.__moveSamples
    const end = samples.findIndex((entry) => entry.z === null)
    const airborne = samples.slice(0, end < 0 ? samples.length : end)
    const from = airborne.find((entry) => entry.home)?.t ?? null
    return {
      ms: from === null ? 0 : (airborne.at(-1)?.t ?? from) - from,
      partway: airborne.filter((entry) => entry.home && entry.z > 5 && entry.z < 90).map((entry) => Math.round(entry.z)),
      top: airborne[0]?.z ?? null,
      openInAir: airborne.some((entry) => entry.open),
    }
  })
  await ctx.page.keyboard.press('Escape')
  await waitForFlightBoardAtRest(ctx.page)
  if (flight.top === null || flight.top < 90) problems.push(`flight: c1 was not at altitude when Move was pressed (${JSON.stringify(flight)}), so its flight home was not checked`)
  else if (flight.partway.length === 0 || flight.ms < 200) problems.push(`flight: Move on a floating card took it home in ${flight.ms.toFixed(0)} ms, seen partway down at z ${flight.partway.join(', ') || 'none'}, not a flight`)
  if (flight.openInAir) problems.push('flight: Move on a floating card opened its panel while c1 was still in the air')
  if (!opened) problems.push('flight: Move on a floating card did not open its panel once the card landed')
}

// A second press on Move while its card flies home cancels the Move: the
// panel stays closed once the card lands. The canvas gate claims the press
// on the card in the scene and relays it to the summary.
export async function secondMoveCancels(ctx) {
  const { go, problems } = ctx
  await go('flight')
  await waitForFlightBoardAtRest(ctx.page)
  const summary = await centerOf(ctx.page, '.l14-card[data-card="c1"] .l14-move summary')
  await ctx.page.click('.l14-card[data-card="c1"] h3')
  if (!await waitForFloatAtRest(ctx.page)) {
    problems.push('flight: a tap did not float c1, so a second press on its Move was not checked')
    return
  }
  await ctx.page.$eval('.l14-card[data-card="c1"] .l14-move summary', (element) => {
    window.__summaryClicks = 0
    element.addEventListener('click', () => { window.__summaryClicks += 1 }, true)
  })
  await ctx.page.mouse.click(summary.x, summary.y)
  const home = await ctx.page.evaluate(() => window.__flight?.flights.get('c1')?.mode === 'home')
  await ctx.page.mouse.click(summary.x, summary.y)
  const clicks = await ctx.page.evaluate(() => window.__summaryClicks)
  await ctx.page.waitForFunction(() => !window.__flight, { timeout: 5_000 }).catch(() => {})
  await new Promise((resolve) => setTimeout(resolve, 200))
  const open = await ctx.page.evaluate(() => Boolean(document.querySelector('.l14-card[data-card="c1"] .l14-move')?.open))
  await ctx.page.keyboard.press('Escape')
  await waitForFlightBoardAtRest(ctx.page)
  if (!home) problems.push('flight: the first press on the floating c1\'s Move did not send it home, so a second press was not checked')
  else if (clicks < 2) problems.push(`flight: ${clicks} of two presses on c1's Move reached its summary while c1 flew home, so a second press was not checked`)
  else if (open) problems.push('flight: a second press on Move while c1 flew home opened its panel once it landed, instead of cancelling')
}

// A Move asked for while a floating card lands waits for the landing, and a
// delete of the Move's card meanwhile drops it: the panel never opens on the
// card being deleted.
export async function deletedCardMoveStaysShut(ctx) {
  const { go, problems } = ctx
  await go('flight')
  await waitForFlightBoardAtRest(ctx.page)
  const other = await ctx.page.$eval('[data-col="today"] .l14-card', (element) => element.dataset.card)
  await ctx.page.click('.l14-card[data-card="c1"] h3')
  if (!await waitForFloatAtRest(ctx.page)) {
    problems.push(`flight: a tap did not float c1, so a delete of ${other} during its waiting Move was not checked`)
    return
  }
  await ctx.page.evaluate((id) => {
    window.__shutSamples = { open: false, landing: false, done: false }
    const sample = () => {
      const S = window.__shutSamples
      if (document.querySelector(`.l14-card[data-card="${id}"] .l14-move`)?.open) S.open = true
      if (window.__flight?.flights.get('c1')?.mode === 'home') S.landing = true
      if (document.querySelector(`.l14-card[data-card="${id}"]`)) requestAnimationFrame(sample)
      else S.done = true
    }
    requestAnimationFrame(sample)
  }, other)
  await ctx.page.$eval(`.l14-card[data-card="${other}"] .l14-move summary`, (element) => element.focus())
  await ctx.page.keyboard.press('Enter')
  await ctx.page.$eval(`.l14-card[data-card="${other}"] .l14-del`, (element) => element.focus())
  await ctx.page.keyboard.press('Enter')
  const done = await ctx.page.waitForFunction(() => window.__shutSamples.done && !window.__flight, { timeout: 10_000 }).then(() => true, () => false)
  const samples = await ctx.page.evaluate(() => window.__shutSamples)
  await waitForFlightBoardAtRest(ctx.page)
  if (!samples.landing) problems.push(`flight: Move on ${other} did not land the floating c1, so a delete during the wait was not checked`)
  else if (!done) problems.push(`flight: ${other}, deleted while its Move waited, was never deleted`)
  else if (samples.open) problems.push(`flight: Move opened its panel on ${other} while ${other} was being deleted`)
}

// A Move asked for from the keyboard on a floating card stays shut when Tab
// takes focus elsewhere before the card lands: the landing does not pull
// focus back to it.
export async function tabAwayKeepsMoveShut(ctx) {
  const { go, problems } = ctx
  await go('flight')
  await waitForFlightBoardAtRest(ctx.page)
  await ctx.page.click('.l14-card[data-card="c1"] h3')
  if (!await waitForFloatAtRest(ctx.page)) {
    problems.push('flight: a tap did not float c1, so a Tab during its Move\'s wait was not checked')
    return
  }
  await ctx.page.$eval('.l14-card[data-card="c1"] .l14-move summary', (element) => element.focus())
  await ctx.page.keyboard.press('Enter')
  const home = await ctx.page.evaluate(() => window.__flight?.flights.get('c1')?.mode === 'home')
  await ctx.page.keyboard.press('Tab')
  await ctx.page.waitForFunction(() => !window.__flight, { timeout: 5_000 }).catch(() => {})
  await new Promise((resolve) => setTimeout(resolve, 200))
  const after = await ctx.page.evaluate(() => ({
    open: Boolean(document.querySelector('.l14-card[data-card="c1"] .l14-move')?.open),
    onSummary: document.activeElement === document.querySelector('.l14-card[data-card="c1"] .l14-move summary'),
  }))
  await ctx.page.keyboard.press('Escape')
  await waitForFlightBoardAtRest(ctx.page)
  if (!home) problems.push('flight: Enter on the floating c1\'s Move did not send it home, so a Tab during the wait was not checked')
  else if (after.open || after.onSummary) problems.push(`flight: c1's Move opened or took focus back after Tab moved on during its wait (${JSON.stringify(after)})`)
}

// A Move asked for while another card crumples waits until that card has
// left the board, so the slots do not move under the open panel.
export async function moveWaitsForCrumple(ctx) {
  const { go, problems } = ctx
  await go('flight')
  await waitForFlightBoardAtRest(ctx.page)
  const [gone, mover] = await ctx.page.$$eval('[data-col="today"] .l14-card', (cards) => cards.slice(0, 2).map((card) => card.dataset.card))
  await ctx.page.evaluate((gone, mover) => {
    window.__crumpleMove = { openWhileThere: false, opened: false, done: false }
    const sample = () => {
      const S = window.__crumpleMove
      const open = Boolean(document.querySelector(`.l14-card[data-card="${mover}"] .l14-move`)?.open)
      if (open) S.opened = true
      if (open && document.querySelector(`.l14-card[data-card="${gone}"]`)) S.openWhileThere = true
      if (!S.done) requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }, gone, mover)
  await ctx.page.focus(`.l14-card[data-card="${gone}"] .l14-del`)
  await ctx.page.keyboard.press('Enter')
  const crumpling = await ctx.page.waitForFunction((id) => window.__flight?.flights.get(id)?.mode === 'crumple', { timeout: 2_000 }, gone).then(() => true, () => false)
  await ctx.page.$eval(`.l14-card[data-card="${mover}"] .l14-move summary`, (element) => element.focus())
  await ctx.page.keyboard.press('Enter')
  await ctx.page.waitForFunction(() => window.__crumpleMove.opened, { timeout: 6_000 }).catch(() => {})
  const result = await ctx.page.evaluate(() => {
    window.__crumpleMove.done = true
    return window.__crumpleMove
  })
  await ctx.page.keyboard.press('Escape')
  await waitForFlightBoardAtRest(ctx.page)
  if (!crumpling) problems.push(`flight: a delete did not crumple ${gone}, so a Move during its crumple was not checked`)
  else if (result.openWhileThere) problems.push(`flight: Move on ${mover} opened while ${gone} was still crumpling off the board`)
  else if (!result.opened) problems.push(`flight: Move on ${mover} never opened after ${gone}'s crumple`)
}
