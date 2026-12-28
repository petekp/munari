// Flight's Move cases for gate:lab-interactions: moving a card by keyboard
// through its Move panel, and a grab while Move is open. Each reads the page's
// own markers (.l14-*, data-col, data-card and window.__flight).

import { waitForFlightBoardAtRest } from '../flightBoard.mjs'
import { centerOf } from './flight-aim.mjs'

// What a moved card's Move control showed when its wait timed out. In CI run
// 52299380840 (2026-12-28) the wait stalled for 30 s and its error named none
// of its conditions. `frame` says whether the page still ran animation
// frames, which waitForFunction needs to look again.
const movedControlState = (page, id) => page.evaluate(async (id) => {
  const control = document.querySelector(`.l14-card[data-card="${id}"] .l14-move summary`)
  const focused = document.activeElement
  const box = control?.getBoundingClientRect()
  const frame = await Promise.race([
    new Promise((resolve) => requestAnimationFrame(() => resolve('ran'))),
    new Promise((resolve) => setTimeout(() => resolve('none in 1 s'), 1_000)),
  ])
  return {
    focused: control === focused,
    activeElement: focused && `${focused.tagName} in card ${focused.closest('[data-card]')?.getAttribute('data-card') ?? 'none'}`,
    box: box && { top: box.top, bottom: box.bottom, windowHeight: innerHeight },
    animations: control?.closest('.l14-slot')?.getAnimations().map((animation) => ({ playState: animation.playState, currentTime: animation.currentTime })),
    frame,
  }
}, id)

export async function moveWithKeyboard(ctx) {
  const { go, problems } = ctx
  await go('flight')
  const movedId = await ctx.page.$eval('[data-col="queue"] .l14-card', element => element.dataset.card)
  const moveSelector = `.l14-card[data-card="${movedId}"]`
  const noteField = await ctx.page.$(`${moveSelector} .l14-note`)
  await noteField.focus()
  await noteField.evaluate((input) => input.select())
  await ctx.page.keyboard.type('Retain this note')
  await ctx.page.focus(`${moveSelector} .l14-move summary`)
  await ctx.page.keyboard.press('Space')
  await ctx.page.keyboard.press('Tab')
  await ctx.page.keyboard.type('t')
  await ctx.page.keyboard.press('Tab')
  await ctx.page.keyboard.type('5')
  await ctx.page.keyboard.press('Tab')
  await ctx.page.keyboard.press('Enter')
  await ctx.page.waitForFunction(id => document.querySelector('[data-col="today"] .l14-slot:last-child .l14-card')?.dataset.card === id, {}, movedId)
  await ctx.page.waitForFunction(id => {
    const control = document.querySelector(`.l14-card[data-card="${id}"] .l14-move summary`)
    if (!control) return false
    const box = control.getBoundingClientRect()
    return control === document.activeElement && box.top >= 0 && box.bottom <= innerHeight && !control.closest('.l14-slot').getAnimations().some(animation => animation.playState === 'running')
  }, {}, movedId).catch(async (cause) => {
    throw new Error(`flight: the moved card's Move control never came to rest on screen with focus: ${JSON.stringify(await movedControlState(ctx.page, movedId))}`, { cause })
  })
  if (!await ctx.page.$eval(`${moveSelector} .l14-move summary`, element => element === document.activeElement)) problems.push('flight: enhanced keyboard move lost focus')
  if (!await noteField.evaluate(element => element.isConnected && element.value === 'Retain this note')) problems.push('flight: enhanced keyboard move replaced or reset the note')
  const moveAnnouncement = await ctx.page.$eval('.l14 [role="status"]', element => element.textContent)
  if (!moveAnnouncement.includes('Today') || !moveAnnouncement.includes('5')) problems.push(`flight: enhanced move was not announced: ${moveAnnouncement}`)
  await go('flight')
  const floatingMoveHeading = await ctx.page.$('[data-col="queue"] .l14-card h3')
  const floatingMoveId = await floatingMoveHeading.evaluate(element => element.closest('[data-card]').dataset.card)
  const floatingMoveBox = await floatingMoveHeading.boundingBox()
  await ctx.page.mouse.click(floatingMoveBox.x + floatingMoveBox.width / 2, floatingMoveBox.y + floatingMoveBox.height / 2)
  await ctx.page.waitForFunction(() => window.__flight?.flight.current?.mode === 'float')
  const floatingMoveSelector = `.l14-card[data-card="${floatingMoveId}"]:not([inert] *) .l14-move`
  await ctx.page.focus(`${floatingMoveSelector} summary`)
  await ctx.page.keyboard.press('Space')
  await ctx.page.waitForFunction(selector => {
    const disclosure = document.querySelector(selector)
    return !window.__flight && disclosure?.open && !disclosure.closest('canvas')
  }, {}, floatingMoveSelector)
  await ctx.page.keyboard.press('Tab')
  await ctx.page.keyboard.type('t')
  await ctx.page.keyboard.press('Tab')
  await ctx.page.keyboard.type('1')
  await ctx.page.keyboard.press('Tab')
  await ctx.page.keyboard.press('Enter')
  await ctx.page.waitForFunction(id => document.querySelector('[data-col="today"] .l14-slot:first-child .l14-card')?.dataset.card === id, {}, floatingMoveId)
  if (!await ctx.page.$eval(`${floatingMoveSelector} summary`, element => element === document.activeElement)) problems.push('flight: opening Move from a floating card lost native control focus')
  await go('flight')
  await ctx.page.click('.l14-card[data-card="c1"] h3')
  await ctx.page.waitForFunction(() => window.__flight?.flight.current?.mode === 'float' && window.__flight.flight.current.plate.p.z > 50)
  // A released card lands in about 40 ms (measured on m2, 2026-12-01), faster than
  // two key presses over the protocol, so both requests are made in one task.
  await ctx.page.evaluate(() => {
    document.querySelector('.l14-card[data-card="c1"]:not([inert] *) .l14-move summary').click()
    document.querySelector('.l14-card[data-card="c2"] .l14-move summary').click()
    if (!window.__flight) throw new Error('flight: the card landed before request supersession could be exercised')
  })
  await ctx.page.waitForFunction(() => !window.__flight && document.querySelector('.l14-card[data-card="c2"] .l14-move').open)
  if (await ctx.page.$eval('.l14-card[data-card="c1"] .l14-move', element => element.open)) problems.push('flight: superseded Move opened the first disclosure')
  await ctx.page.focus('.l14-card[data-card="c1"] .l14-move summary')
  await ctx.page.keyboard.press('Space')
  if (!await ctx.page.$eval('.l14-card[data-card="c1"] .l14-move', element => element.open)) problems.push('flight: superseded Move blocked the next activation')
  for (const requestedCard of ['c1', 'c2']) {
    for (const dismissal of ['Escape', 'outside', 'repeat']) {
      await go('flight')
      const heading = await ctx.page.$('.l14-card[data-card="c1"] h3')
      await heading.click()
      await ctx.page.waitForFunction(() => window.__flight?.flight.current?.mode === 'float' && window.__flight.flight.current.plate.p.z > 50)
      const disclosure = `.l14-card[data-card="${requestedCard}"]:not([inert] *) .l14-move`
      await ctx.page.evaluate((selector, how) => {
        const summary = document.querySelector(`${selector} summary`)
        const note = document.querySelector('.l14-card[data-card="c6"] .l14-note')
        summary.click()
        if (!window.__flight) throw new Error('flight: the card landed before deferred dismissal could be exercised')
        if (how === 'outside') {
          note.focus()
          note.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
        } else if (how === 'repeat') summary.click()
        else summary.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      }, disclosure, dismissal)
      if (dismissal === 'outside') await ctx.page.keyboard.type('Keep focus here')
      await ctx.page.waitForFunction(() => !window.__flight)
      if (await ctx.page.$eval(disclosure, element => element.open)) problems.push(`flight: ${dismissal} reopened deferred Move for ${requestedCard}`)
      if (dismissal === 'outside' && !await ctx.page.$eval('.l14-card[data-card="c6"] .l14-note', element => element === document.activeElement && element.value === 'Keep focus here')) problems.push(`flight: cancelled Move for ${requestedCard} stole note focus`)
    }
  }
}

// A press on a card's title closes its open Move panel, and the flight has to
// measure the card after that, or it carries the open card's height.
export async function grabWithMoveOpen(ctx) {
  const { go, problems } = ctx
  await go('flight')
  await waitForFlightBoardAtRest(ctx.page)
  const closedHeight = await ctx.page.$eval('.l14-card[data-card="c1"]', (element) => element.getBoundingClientRect().height)
  await ctx.page.click('.l14-card[data-card="c1"] .l14-move summary')
  await ctx.page.waitForSelector('.l14-card[data-card="c1"] .l14-move[open]')
  const title = await centerOf(ctx.page, '.l14-card[data-card="c1"] h3')
  await ctx.page.mouse.move(title.x, title.y)
  await ctx.page.mouse.down()
  await ctx.page.waitForFunction(() => window.__flight?.flight.current, { timeout: 5_000 }).catch(() => {})
  const flightHeight = await ctx.page.evaluate(() => window.__flight?.flight.current?.h)
  await ctx.page.mouse.move(title.x + 40, title.y + 40, { steps: 4 })
  // A still release, so the card lands under the hand rather than where a
  // throw would carry it.
  await new Promise((resolve) => setTimeout(resolve, 100))
  await ctx.page.mouse.up()
  await ctx.page.waitForFunction(() => !window.__flight, { timeout: 5_000 }).catch(() => {})
  await waitForFlightBoardAtRest(ctx.page)
  if (flightHeight === undefined) problems.push('flight: a press on a title with Move open did not lift the card')
  else if (Math.abs(flightHeight - closedHeight) > 1) problems.push(`flight: a card lifted with Move open kept the open height (${flightHeight} px, closed ${closedHeight} px)`)

  // A press on the card below closes the open panel too, and that card has to
  // lift from where the hand pressed it, before the panel's height left.
  await ctx.page.click('.l14-card[data-card="c1"] .l14-move summary')
  await ctx.page.waitForSelector('.l14-card[data-card="c1"] .l14-move[open]')
  const below = await ctx.page.$eval('.l14-card[data-card="c2"]', (card) => {
    const box = card.getBoundingClientRect()
    const title = card.querySelector('h3').getBoundingClientRect()
    const press = { x: title.x + title.width / 2, y: title.y + title.height / 2 }
    const above = document.querySelector('.l14-card[data-card="c1"]').getBoundingClientRect()
    return { press, holdY: box.top + box.height / 2 - press.y, shifted: above.bottom <= box.top && Math.abs(above.x - box.x) < 1 }
  })
  if (!below.shifted) problems.push('flight: c2 is not below c1, so a press below an open Move was not exercised')
  const queueBefore = await ctx.page.$$eval('[data-col="queue"] .l14-slot .l14-card', (cards) => cards.map((card) => card.dataset.card))
  await ctx.page.mouse.move(below.press.x, below.press.y)
  await ctx.page.mouse.down()
  const holdY = await ctx.page.waitForFunction(() => window.__flight?.flight.current?.hold.y, { timeout: 5_000 })
    .then((handle) => handle.jsonValue(), () => undefined)
  await new Promise((resolve) => setTimeout(resolve, 150))
  const openWhileHeld = await ctx.page.$eval('.l14-card[data-card="c1"] .l14-move', (element) => element.open)
  await ctx.page.mouse.up()
  const open = await ctx.page.waitForFunction(() => !document.querySelector('.l14-card[data-card="c1"] .l14-move').open, { timeout: 1_000 }).then(() => false, () => true)
  await ctx.page.keyboard.press('Escape')
  await ctx.page.waitForFunction(() => !window.__flight, { timeout: 5_000 }).catch(() => {})
  await waitForFlightBoardAtRest(ctx.page)
  const after = await ctx.page.evaluate((open) => ({
    open,
    queue: [...document.querySelectorAll('[data-col="queue"] .l14-slot .l14-card')].map((card) => card.dataset.card),
  }), open)
  if (holdY === undefined) problems.push('flight: a press on the card below an open Move did not lift it')
  else if (Math.abs(holdY - below.holdY) > 2) problems.push(`flight: the card below an open Move lifted ${(holdY - below.holdY).toFixed(0)} px from where the hand pressed it`)
  if (!openWhileHeld) problems.push('flight: an open Move closed while the hand still held the card below it, moving that card out from under the hand')
  if (after.open) problems.push('flight: an open Move stayed open after a press on the card below was released')
  if (after.queue.join() !== queueBefore.join()) problems.push(`flight: a still press on the card below an open Move reordered Queue from ${queueBefore.join()} to ${after.queue.join()}`)
}
