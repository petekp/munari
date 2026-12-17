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
import { outsidePressLandsFloat, refusedCardLeaves, stackedCardTakesPress, touchOutsidePressLandsFloat, twoCardsAirborne } from './flight-airborne.mjs'
import { flickLandsWhereAimed, touchFlickLandsWhereAimed } from './flight-flick.mjs'
import { phoneBoardFits, phoneDragStaysInToday, swipeWhileFloatingLandsOnly, touchDeleteTarget, touchScrollsFromBody } from './flight-phone.mjs'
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
  outsidePressLandsFloat, touchOutsidePressLandsFloat, moveFliesHome, secondMoveCancels, deletedCardMoveStaysShut,
  tabAwayKeepsMoveShut, moveWaitsForCrumple, refusedCardLeaves, flickLandsWhereAimed, touchFlickLandsWhereAimed,
  phoneBoardFits, touchScrollsFromBody, touchDeleteTarget, phoneDragStaysInToday, swipeWhileFloatingLandsOnly,
  undoRestoresCard, restoreEmptyBoard,
]

export const flightCases = STEPS.map((step) => step.name)

/** Runs each Flight step the run includes as its own case, through `ctx.runCase`. */
export async function walkFlight(ctx) {
  for (const step of STEPS) if (ctx.runs(step.name)) await ctx.runCase(step.name, () => step(ctx))
}
