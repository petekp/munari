// The Flight part of gate:lab-interactions: deleting, focus after a keyboard
// delete and a keyboard delete of a held card, then the Move, hold, touch,
// airborne, Move-wait, flick, phone and undo cases in flight-move.mjs,
// flight-hold.mjs, flight-touch.mjs, flight-airborne.mjs, flight-move-wait.mjs,
// flight-flick.mjs, flight-phone.mjs and flight-undo.mjs. Each reads the page's own markers (.l14-*, data-col,
// data-card and window.__flight). `ctx.page` is the page `go` last opened.
// Each step is one case of the gate's fault report, named for its function,
// and opens its own page, so any of them runs alone.

import { waitForFlightBoardAtRest } from '../flightBoard.mjs'
import { grabWithMoveOpen, moveWithKeyboard } from './flight-move.mjs'
import { dropBeforeHold, landFloatFromShell, pointerFocusRing, releaseTouchAboveFrame, restWhileFloating } from './flight-hold.mjs'
import { moveUnderSecondFinger, secondFingerOnHeldCard, tapBelowOpenMove, touchRegrabFloating } from './flight-touch.mjs'
import { floatingDeleteCallOff, outsidePressLandsFloat, refusedCardLeaves, stackedCardTakesPress, touchOutsidePressLandsFloat, twoCardsAirborne } from './flight-airborne.mjs'
import { flickLandsWhereAimed, touchFlickLandsWhereAimed } from './flight-flick.mjs'
import { phoneBoardFits, phoneDragStaysInToday, phoneEdgeScroll, swipeWhileFloatingLandsOnly, touchDeleteTarget, touchScrollsFromBody } from './flight-phone.mjs'
import { restoreEmptyBoard, undoRestoresCard } from './flight-undo.mjs'
import { deletedCardMoveStaysShut, moveFliesHome, moveWaitsForCrumple, secondMoveCancels, tabAwayKeepsMoveShut } from './flight-move-wait.mjs'

async function erase(ctx, nextCount) {
  await waitForFlightBoardAtRest(ctx.page)
  const title = await ctx.page.$eval('[data-card] h3', (element) => element.textContent)
  const button = await ctx.page.$(`aria/Delete ${title}[role="button"]`)
  if (!button) {
    ctx.problems.push(`flight: no button is named "Delete ${title}"`)
    return
  }
  await button.click()
  await ctx.page.waitForFunction((count) => document.querySelectorAll('.l14-slot').length === count, { timeout: 10_000 }, nextCount)
  const status = await ctx.page.$eval('.l14 [role="status"]', (element) => element.textContent)
  const announced = [`${title} deleted. Control Z undoes.`, `${title} deleted. Command Z undoes.`]
  if (!announced.includes(status)) ctx.problems.push(`flight: deleting "${title}" announced "${status}"`)
}

// A press on the ✕ starts the crumple, but a hand that slides off before the
// sheet balls up (0.62 s) calls the delete off, as a button's click is. The
// slide waits for a visible crush (crumpleT past the 0.18 s rise), so the
// card has to unfold back into its slot, and the hand then stays down past
// the 0.62 s mark, so a crush that kept running would ball the card up.
async function slideOffKeepsCard(ctx) {
  const { page, problems } = ctx
  await waitForFlightBoardAtRest(page)
  const deletion = await page.$eval('.l14-card[data-card="c1"] .l14-del', (element) => {
    const box = element.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  await page.mouse.move(deletion.x, deletion.y)
  const pressedAt = Date.now()
  await page.mouse.down()
  const crumpled = await page.waitForFunction(() => (window.__flight?.flights.get('c1')?.crumpleT ?? 0) > 0.25, { timeout: 2_000 }).then(() => true, () => false)
  await page.mouse.move(deletion.x - 60, deletion.y + 60, { steps: 4 })
  const crumpleT = await page.evaluate(() => window.__flight?.flights.get('c1')?.crumpleT ?? 0)
  const slidMs = Date.now() - pressedAt
  await new Promise((resolve) => setTimeout(resolve, 500))
  const heldT = await page.evaluate(() => window.__flight?.flights.get('c1')?.crumpleT ?? 0)
  await page.mouse.up()
  const before = problems.length
  if (!crumpled) problems.push('flight: a press on the ✕ never visibly crushed c1, so a slide off it was not checked')
  else if (crumpleT >= 0.6) problems.push(`flight: the press on c1's ✕ ran ${slidMs} ms, to crumpleT ${crumpleT.toFixed(2)} s, too close to the 0.62 s crush for a slide off it to count`)
  else if (heldT > crumpleT + 0.02) problems.push(`flight: c1's crush ran on from ${crumpleT.toFixed(2)} s to ${heldT.toFixed(2)} s while the hand that slid off the ✕ stayed down`)
  const landed = await page.waitForFunction(() => !window.__flight?.flights.size, { timeout: 5_000 }).then(() => true, () => false)
  await waitForFlightBoardAtRest(page)
  const after = await page.evaluate(() => ({
    place: [...document.querySelectorAll('[data-col="queue"] .l14-card')].findIndex((card) => card.dataset.card === 'c1'),
    present: Boolean(document.querySelector('.l14-card[data-card="c1"]')),
    status: document.querySelector('.l14 [role="status"]')?.textContent ?? '',
  }))
  if (problems.length > before) return false
  if (!after.present) problems.push('flight: a press that slid off the ✕ before the card balled up deleted c1')
  else if (after.place !== 0) problems.push(`flight: a press that slid off the ✕ left c1 at place ${after.place + 1} in Queue, not first`)
  else if (!landed) problems.push('flight: c1, called off before it balled up, never landed back in its slot')
  else if (after.status.includes('deleted')) problems.push(`flight: a press that slid off the ✕ announced "${after.status}"`)
  return problems.length === before
}

// Escape calls a held delete off even while another card's Move panel has
// focus. The panel stops the Escape that closes it, so Flight has to hear it
// first.
async function escapeOverMovePanel(ctx) {
  const { page, problems } = ctx
  const other = await page.$eval('.l14-card:not([data-card="c1"])', (card) => card.dataset.card)
  await page.focus(`.l14-card[data-card="${other}"] .l14-move summary`)
  await page.keyboard.press('Enter')
  const open = await page.waitForFunction((id) => document.querySelector(`.l14-card[data-card="${id}"] .l14-move`)?.open, { timeout: 2_000 }, other).then(() => true, () => false)
  const deletion = await page.$eval('.l14-card[data-card="c1"] .l14-del', (element) => {
    const box = element.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  await page.mouse.move(deletion.x, deletion.y)
  await page.mouse.down()
  const crushing = await page.waitForFunction(() => (window.__flight?.flights.get('c1')?.crumpleT ?? 0) > 0.1, { timeout: 2_000 }).then(() => true, () => false)
  const panelFocused = await page.evaluate((id) => Boolean(document.activeElement?.closest(`.l14-card[data-card="${id}"] .l14-move`)), other)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForFunction(() => !window.__flight?.flights.size, { timeout: 5_000 }).catch(() => {})
  await waitForFlightBoardAtRest(page)
  const kept = await page.$('.l14-card[data-card="c1"]')
  if (!open || !crushing || !panelFocused) problems.push(`flight: Escape over an open Move panel was not checked (panel open ${open}, crushing ${crushing}, panel focused ${panelFocused})`)
  else if (!kept) problems.push(`flight: Escape while ${other}'s Move panel had focus did not call c1's delete off`)
  return open && crushing && panelFocused && Boolean(kept)
}

async function deleteCards(ctx) {
  const { go, problems } = ctx
  await go('flight')
  for (const button of ['right', 'middle']) {
    const deletion = await ctx.page.$('[data-card] .l14-del')
    await deletion.click({ button })
    const title = await ctx.page.$('[data-card] h3')
    const box = await title.boundingBox()
    await ctx.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await ctx.page.mouse.down({ button })
    await ctx.page.mouse.move(850, 210, { steps: 5 })
    await ctx.page.mouse.up({ button })
    if (await ctx.page.$$eval('.l14-slot', elements => elements.length) !== 8 || await ctx.page.evaluate(() => Boolean(window.__flight))) problems.push(`flight: ${button} press deleted or lifted a card`)
  }
  if (!await slideOffKeepsCard(ctx)) return
  if (!await escapeOverMovePanel(ctx)) return
  await erase(ctx, 7)
  await erase(ctx, 6)
  const flightCounts = await ctx.page.evaluate(() => [...document.querySelectorAll('.l14-count')].map((el) => el.textContent))
  if (flightCounts.map(Number).join(',') !== '2,4') problems.push(`flight counts were ${flightCounts.join(',')} after two deletes`)
}

// A keyboard delete moves focus to the next card's ✕, so the keyboard user
// is not dropped back at the top of the page.
async function keyboardDeleteFocus(ctx) {
  const { go, problems } = ctx
  // A press during the crumple on another card's title lifts that card and
  // moves no focus, so focus still moves on to the next card's ✕. A press
  // that focuses another card's note keeps focus there.
  for (const pressDuringCrumple of [null, 'h3', '.l14-note']) {
    const when = pressDuringCrumple ? ` after a press on c3's ${pressDuringCrumple} during the crumple` : ''
    await go('flight')
    await waitForFlightBoardAtRest(ctx.page)
    const pressAt = pressDuringCrumple && await ctx.page.$eval(`.l14-card[data-card="c3"] ${pressDuringCrumple}`, (element) => {
      const box = element.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })
    await ctx.page.$eval('.l14-card[data-card="c1"] .l14-del', (element) => element.focus())
    await ctx.page.keyboard.press('Enter')
    const crumpled = await ctx.page.waitForFunction(() => window.__flight?.flights.get('c1')?.mode === 'crumple', { timeout: 5_000 }).then(() => true, () => false)
    if (!crumpled) {
      problems.push(`flight: a keyboard delete did not crumple the card, so focus after the animated delete${when} was not checked`)
      continue
    }
    if (pressAt) {
      await ctx.page.mouse.move(pressAt.x, pressAt.y)
      await ctx.page.mouse.down()
      const pressedDuringCrumple = await ctx.page.evaluate(() => window.__flight?.flights.get('c1')?.mode === 'crumple')
      await ctx.page.mouse.up()
      if (!pressedDuringCrumple) {
        problems.push(`flight: the press came after the crumple ended, so focus${when} was not checked`)
        continue
      }
    }
    const expected = pressDuringCrumple === '.l14-note' ? '.l14-card[data-card="c3"] .l14-note' : '.l14-card[data-card="c2"] .l14-del'
    const settled = await ctx.page.waitForFunction(
      (selector) => document.querySelectorAll('.l14-slot').length === 7 && !window.__flight?.flights.has('c1') &&
        document.activeElement?.matches(selector),
      { timeout: 10_000 },
      expected,
    ).then(() => true, () => false)
    if (!settled) {
      const active = await ctx.page.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.className}`)
      problems.push(`flight: a keyboard delete of the first card${when} left focus on ${active}, not ${expected}`)
    }
    if (pressDuringCrumple) await ctx.page.keyboard.press('Escape')
    await ctx.page.waitForFunction(() => !window.__flight, { timeout: 5_000 }).catch(() => {})
    await waitForFlightBoardAtRest(ctx.page)
  }
}

async function keyboardDeleteOfHeldCard(ctx) {
  const { go, problems } = ctx
  await go('flight')
  await waitForFlightBoardAtRest(ctx.page)
  const title = await ctx.page.$eval('.l14-card[data-card="c1"] h3', (element) => {
    const box = element.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  await ctx.page.mouse.move(title.x, title.y)
  await ctx.page.mouse.down()
  await ctx.page.mouse.move(title.x + 4, title.y + 30, { steps: 4 })
  const held = await ctx.page.waitForFunction(() => {
    const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
    return window.__flight?.flight.current?.mode === 'held' && Boolean(slot) && getComputedStyle(slot).visibility === 'hidden'
  }, { timeout: 10_000 }).then(() => true, () => false)
  if (!held) {
    problems.push('flight: a mouse drag did not put the card in the scene, so a delete of a held card was not exercised')
    await ctx.page.mouse.up()
    return
  }
  // The hand can leave the board, and the held card is drawn outside it, so
  // the page and every control must show the grabbing cursor too.
  const cursors = await ctx.page.evaluate(() => Object.fromEntries(
    [['board', '.l14-board'], ['page', 'body'], ['control', '.l14-card[data-card="c2"] .l14-del']]
      .map(([name, selector]) => [name, getComputedStyle(document.querySelector(selector) ?? document.body).cursor]),
  ))
  const notGrabbing = Object.entries(cursors).filter(([, cursor]) => cursor !== 'grabbing')
  if (notGrabbing.length > 0) problems.push(`flight: while the scene held a dragged card the cursor was not grabbing on ${JSON.stringify(Object.fromEntries(notGrabbing))}`)
  const focused = await ctx.page.$eval('.l14-card[data-card="c1"] .l14-del', (element) => {
    window.__deleteClicks = 0
    element.addEventListener('click', () => { window.__deleteClicks += 1 }, true)
    element.focus()
    return document.activeElement === element
  })
  await ctx.page.keyboard.press('Enter')
  await new Promise((resolve) => setTimeout(resolve, 200))
  const attempt = await ctx.page.evaluate(() => ({ mode: window.__flight?.flight.current?.mode, clicks: window.__deleteClicks }))
  await ctx.page.mouse.up()
  const handAfterRelease = await ctx.page.$eval('.l14-board', (element) => element.hasAttribute('data-hand'))
  if (!focused || attempt.clicks < 1) problems.push(`flight: Enter on a held card's ✕ never reached it (focused ${focused}, clicks ${attempt.clicks}), so a delete of a held card was not exercised`)
  else if (attempt.mode !== 'held') problems.push(`flight: a keyboard delete of a card the mouse held took it from the hand (mode ${attempt.mode})`)
  if (handAfterRelease) problems.push('flight: the board still marked a hand after the mouse let go, so the grabbing cursor stayed')
}

// Liftoff, landing, held-card rendering and the crumple shadow belong to
// gate:gpu-flight-handoff.
const STEPS = [
  deleteCards, keyboardDeleteFocus, moveWithKeyboard, dropBeforeHold, grabWithMoveOpen, restWhileFloating,
  pointerFocusRing, landFloatFromShell, releaseTouchAboveFrame, secondFingerOnHeldCard, keyboardDeleteOfHeldCard,
  moveUnderSecondFinger, tapBelowOpenMove, touchRegrabFloating, twoCardsAirborne, stackedCardTakesPress,
  outsidePressLandsFloat, touchOutsidePressLandsFloat, floatingDeleteCallOff, moveFliesHome, secondMoveCancels, deletedCardMoveStaysShut,
  tabAwayKeepsMoveShut, moveWaitsForCrumple, refusedCardLeaves, flickLandsWhereAimed, touchFlickLandsWhereAimed,
  phoneBoardFits, touchScrollsFromBody, touchDeleteTarget, phoneDragStaysInToday, phoneEdgeScroll, swipeWhileFloatingLandsOnly,
  undoRestoresCard, restoreEmptyBoard,
]

export const flightCases = STEPS.map((step) => step.name)

/** Runs each Flight step the run includes as its own case, through `ctx.runCase`. */
export async function walkFlight(ctx) {
  for (const step of STEPS) if (ctx.runs(step.name)) await ctx.runCase(step.name, () => step(ctx))
}
