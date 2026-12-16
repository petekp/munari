// Flight's undo cases for gate:lab-interactions: Undo, or Control Z, puts a
// deleted card back where it was with what the user wrote on it, and an empty
// board restores as it loads.

import { waitForFlightBoardAtRest } from '../flightBoard.mjs'

const slotsAtRest = (count) => document.querySelectorAll('.l14-slot').length === count && !window.__flight
const status = (page) => page.$eval('.l14 [role="status"]', (element) => element.textContent)
const columns = (page) => page.evaluate(() => Object.fromEntries(['queue', 'today'].map((col) => [col,
  [...document.querySelectorAll(`[data-col="${col}"] .l14-slot .l14-card`)].map((card) => card.dataset.card).join(',')])))

export async function undoRestoresCard(ctx) {
  await ctx.go('flight')
  await waitForFlightBoardAtRest(ctx.page)
  const note = '.l14-card[data-card="c2"] .l14-note'
  await ctx.page.click(note)
  await ctx.page.$eval(note, (input) => input.select())
  await ctx.page.keyboard.type('Kept through undo')
  await ctx.page.focus('.l14-card[data-card="c2"] .l14-del')
  await ctx.page.keyboard.press('Enter')
  const deleted = await ctx.page.waitForFunction(slotsAtRest, { timeout: 10_000 }, 7).then(() => true, () => false)
  if (!deleted) {
    ctx.problems.push('flight: Enter on c2\'s ✕ did not delete it, so Undo was not checked')
    return
  }
  const bar = await ctx.page.$eval('.l14-undo', (element) => {
    const button = element.querySelector('button')
    return { text: element.textContent, description: document.getElementById(button?.getAttribute('aria-describedby') ?? '')?.textContent ?? '' }
  }).catch(() => null)
  if (!bar?.text.includes('Flick me across')) {
    ctx.problems.push(`flight: no Undo bar named the deleted c2 (${bar?.text ?? 'no bar'})`)
    return
  }
  if (!bar.description.includes('Flick me across')) ctx.problems.push(`flight: the Undo button does not name the card it restores (described as ${JSON.stringify(bar.description)})`)
  const deletedSaid = await status(ctx.page)
  if (!/Flick me across deleted\. (Control|Command) Z undoes\./.test(deletedSaid)) ctx.problems.push(`flight: deleting c2 announced ${JSON.stringify(deletedSaid)}, not its title and the undo key`)
  await ctx.page.click('.l14-undo button')
  const restored = await ctx.page.waitForFunction(slotsAtRest, { timeout: 5_000 }, 8).then(() => true, () => false)
  await waitForFlightBoardAtRest(ctx.page)
  const after = await ctx.page.evaluate(() => ({
    queue: [...document.querySelectorAll('[data-col="queue"] .l14-card')].map((card) => card.dataset.card).join(','),
    note: document.querySelector('.l14-card[data-card="c2"] .l14-note')?.value ?? null,
    focus: document.activeElement?.matches('.l14-card[data-card="c2"] .l14-del') ? 'c2' : `${document.activeElement?.closest('.l14-card')?.dataset.card ?? ''} ${document.activeElement?.className ?? ''}`,
    bar: Boolean(document.querySelector('.l14-undo')),
  }))
  if (!restored || after.queue !== 'c1,c2,c3,c4') ctx.problems.push(`flight: Undo put c2 back out of place (Queue ${after.queue})`)
  if (after.note !== 'Kept through undo') ctx.problems.push(`flight: Undo lost c2's note (${JSON.stringify(after.note)})`)
  if (after.focus !== 'c2') ctx.problems.push(`flight: focus after the last Undo went to ${after.focus}, not the restored c2's ✕`)
  if (after.bar) ctx.problems.push('flight: the Undo bar stayed open with nothing left to undo')
  const restoredSaid = await status(ctx.page)
  if (restoredSaid !== 'Flick me across restored.') ctx.problems.push(`flight: Undo announced ${JSON.stringify(restoredSaid)}, not that c2 was restored`)

  await ctx.page.keyboard.press('Enter')
  const deletedAgain = await ctx.page.waitForFunction(slotsAtRest, { timeout: 10_000 }, 7).then(() => true, () => false)
  await ctx.page.keyboard.down('Control')
  await ctx.page.keyboard.press('z')
  await ctx.page.keyboard.up('Control')
  const keyRestored = deletedAgain && await ctx.page.waitForFunction(slotsAtRest, { timeout: 5_000 }, 8).then(() => true, () => false)
  const byKey = await columns(ctx.page)
  if (!keyRestored || byKey.queue !== 'c1,c2,c3,c4') ctx.problems.push(`flight: Control Z after a delete left Queue ${byKey.queue}, not c1,c2,c3,c4`)
}

// The last card goes from the keyboard, so focus has to find the Restore
// button; c1's note is edited first, so a Restore that kept the old cards
// shows.
export async function restoreEmptyBoard(ctx) {
  await ctx.go('flight')
  await waitForFlightBoardAtRest(ctx.page)
  const note = '.l14-card[data-card="c1"] .l14-note'
  await ctx.page.click(note)
  await ctx.page.$eval(note, (input) => input.select())
  await ctx.page.keyboard.type('Edited before the restore')
  for (const button of (await ctx.page.$$('.l14-del')).slice(0, -1)) {
    await button.focus()
    await ctx.page.keyboard.press('Enter')
  }
  const leftOne = await ctx.page.waitForFunction(slotsAtRest, { timeout: 15_000 }, 1).then(() => true, () => false)
  if (leftOne) {
    await ctx.page.focus('.l14-slot .l14-del')
    await ctx.page.keyboard.press('Enter')
  }
  const emptied = leftOne && await ctx.page.waitForFunction(slotsAtRest, { timeout: 10_000 }, 0).then(() => true, () => false)
  const restore = emptied ? await ctx.page.$('.l14-empty button') : null
  if (!restore) {
    ctx.problems.push(`flight: deleting every card left ${emptied ? 'no Restore button' : 'cards on the board'}, so Restore was not checked`)
    return
  }
  await ctx.page.waitForFunction(() => document.activeElement?.matches('.l14-empty button'), { timeout: 2_000 }).catch(() => {})
  if (!await restore.evaluate((button) => button === document.activeElement)) ctx.problems.push('flight: deleting the last card from the keyboard did not move focus to Restore the board')
  await restore.click()
  const restored = await ctx.page.waitForFunction(slotsAtRest, { timeout: 5_000 }, 8).then(() => true, () => false)
  if (!restored) {
    ctx.problems.push('flight: Restore the board did not bring back all eight cards')
    return
  }
  await waitForFlightBoardAtRest(ctx.page)
  const after = await ctx.page.evaluate(() => ({
    note: document.querySelector('.l14-slot .l14-card[data-card="c1"] .l14-note')?.value ?? null,
    done: document.querySelector('.l14-slot .l14-card[data-card="c8"] input[type="checkbox"]')?.checked ?? null,
    focus: document.activeElement?.matches('.l14-card[data-card="c1"] .l14-del') ?? false,
    empty: Boolean(document.querySelector('.l14-empty')),
    bar: Boolean(document.querySelector('.l14-undo')),
  }))
  const order = await columns(ctx.page)
  const said = await status(ctx.page)
  if (order.queue !== 'c1,c2,c3,c4' || order.today !== 'c5,c6,c7,c8') ctx.problems.push(`flight: Restore the board left Queue ${order.queue} and Today ${order.today}`)
  if (after.note !== 'I ride along' || after.done !== true || after.empty || after.bar) ctx.problems.push(`flight: after Restore the board was not as it loads (c1 note ${JSON.stringify(after.note)}, c8 done ${after.done}, empty note ${after.empty}, Undo bar ${after.bar})`)
  if (!after.focus) ctx.problems.push('flight: Restore the board did not move focus to c1\'s ✕')
  if (said !== 'Board restored.') ctx.problems.push(`flight: Restore announced ${JSON.stringify(said)}`)
}
