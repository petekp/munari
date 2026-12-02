// The Flight part of gate:lab-interactions: deleting, keyboard Move and reduced
// motion on the /gpu Flight, read through the page's own markers (.l14-*,
// data-col, data-card and window.__flight). `ctx.page` is the page `go` last opened.

import { waitForFlightBoardAtRest } from '../flightBoard.mjs'

async function erase(ctx, nextCount) {
  await waitForFlightBoardAtRest(ctx.page)
  const button = await ctx.page.$('[data-card] .l14-del')
  await button.click()
  await ctx.page.waitForFunction((count) => document.querySelectorAll('.l14-slot').length === count, { timeout: 10_000 }, nextCount)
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
    if (await ctx.page.$$eval('.l14-slot', elements => elements.length) !== 9 || await ctx.page.evaluate(() => Boolean(window.__flight))) problems.push(`flight: ${button} press deleted or lifted a card`)
  }
  await erase(ctx, 8)
  await erase(ctx, 7)
  const flightCounts = await ctx.page.evaluate(() => [...document.querySelectorAll('.l14-count')].map((el) => el.textContent))
  if (flightCounts.map(Number).join(',') !== '3,4') problems.push(`flight counts were ${flightCounts.join(',')} after two deletes`)
}

async function moveWithKeyboard(ctx) {
  const { go, problems } = ctx
  await go('flight')
  const movedId = await ctx.page.$eval('[data-col="queue"] .l14-card', element => element.dataset.card)
  const moveSelector = `.l14-card[data-card="${movedId}"]`
  const noteField = await ctx.page.$(`${moveSelector} .l14-note`)
  await noteField.focus()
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
  }, {}, movedId)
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

async function followReducedMotion(ctx) {
  const { problems } = ctx
  await ctx.page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await ctx.page.reload({ waitUntil: 'load' })
  await ctx.page.waitForSelector('.l14[data-reduced-motion="true"] .l14-card')
  for (const requestedCard of ['c1', 'c2']) {
    await ctx.page.reload({ waitUntil: 'load' })
    await ctx.page.waitForFunction(() => document.querySelectorAll('.l14-slot').length === 9)
    await ctx.page.evaluate(() => document.fonts.ready)
    for (let tab = 0; tab < 12; tab++) {
      await ctx.page.keyboard.press('Tab')
      if (await ctx.page.$eval(`.l14-card[data-card="${requestedCard}"] .l14-move summary`, element => element === document.activeElement)) break
    }
    if (!await ctx.page.$eval(`.l14-card[data-card="${requestedCard}"] .l14-move summary`, element => element === document.activeElement)) throw new Error(`flight: Tab did not reach ${requestedCard} Move`)
    const grab = await ctx.page.$eval('.l14-card[data-card="c1"] h3', element => {
      const box = element.getBoundingClientRect()
      return { x: box.left + 20, y: box.top + 20 }
    })
    await ctx.page.mouse.move(grab.x, grab.y)
    await ctx.page.mouse.down()
    await ctx.page.mouse.move(grab.x + 20, grab.y + 20, { steps: 3 })
    await ctx.page.keyboard.press('Space')
    await ctx.page.keyboard.press('Tab')
    await ctx.page.keyboard.type('t')
    await ctx.page.keyboard.press('Tab')
    await ctx.page.keyboard.type('5')
    await ctx.page.keyboard.press('Tab')
    await ctx.page.keyboard.press('Enter')
    await ctx.page.waitForFunction(id => document.querySelector('[data-col="today"] .l14-slot:last-child .l14-card')?.dataset.card === id, {}, requestedCard)
    const resting = await ctx.page.$eval('.l14-card[data-card="c1"]', element => {
      const card = element.getBoundingClientRect()
      const slot = element.closest('.l14-slot').getBoundingClientRect()
      return Math.hypot(card.left - slot.left, card.top - slot.top) < 1
    })
    if (!resting) problems.push(`flight: Move for ${requestedCard} left the native carry under the pointer`)
    const committed = await ctx.page.$$eval('[data-col]', columns => columns.map(column => [...column.querySelectorAll('[data-card]')].map(card => card.dataset.card)))
    await ctx.page.mouse.move(grab.x + 50, grab.y + 20, { steps: 3 })
    await ctx.page.mouse.up()
    const afterPointer = await ctx.page.$$eval('[data-col]', columns => columns.map(column => [...column.querySelectorAll('[data-card]')].map(card => card.dataset.card)))
    if (JSON.stringify(committed) !== JSON.stringify(afterPointer)) problems.push(`flight: pointer movement overrode Move for ${requestedCard}`)
  }
  await ctx.page.reload({ waitUntil: 'load' })
  await ctx.page.waitForSelector('.l14[data-reduced-motion="true"] .l14-card')
  const reducedCard = await ctx.page.$eval('[data-col="queue"] .l14-card h3', element => {
    const box = element.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, id: element.closest('[data-card]').dataset.card }
  })
  const reducedTarget = await ctx.page.$eval('[data-col="today"] ul', element => {
    const box = element.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + 10 }
  })
  await ctx.page.mouse.move(reducedCard.x, reducedCard.y)
  await ctx.page.mouse.down()
  await ctx.page.mouse.move(reducedTarget.x, reducedTarget.y, { steps: 10 })
  await ctx.page.mouse.up()
  await ctx.page.waitForFunction(id => Boolean(document.querySelector(`[data-col="today"] .l14-card[data-card="${id}"]`)), {}, reducedCard.id)
  if (await ctx.page.evaluate(() => Boolean(window.__flight))) problems.push('flight: initially reduced drag entered physical flight')
  const reducedTransforms = await ctx.page.$$eval('.l14-slot', elements => elements.some(element => element.getAnimations().some(animation => animation.playState === 'running')))
  if (reducedTransforms) problems.push('flight: reduced drag animated layout')
  await ctx.page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }])
  await ctx.page.waitForSelector('.l14[data-reduced-motion="false"]')
  const floatingHeading = await ctx.page.$('[data-col="queue"] .l14-card h3')
  const floatingBox = await floatingHeading.boundingBox()
  await ctx.page.mouse.click(floatingBox.x + floatingBox.width / 2, floatingBox.y + floatingBox.height / 2)
  await ctx.page.waitForFunction(() => window.__flight?.flight.current?.mode === 'float')
  await ctx.page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await ctx.page.waitForFunction(() => !window.__flight)
  if (await ctx.page.$$eval('.l14-slot', elements => elements.length) !== 9 || !await ctx.page.$(`[data-col="today"] .l14-card[data-card="${reducedCard.id}"]`)) problems.push('flight: preference change lost a card or its committed destination')
  await ctx.page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }])
  await ctx.page.waitForSelector('.l14[data-reduced-motion="false"]')
  const crumpleButton = await ctx.page.$('[data-card] .l14-del')
  const crumpleBox = await crumpleButton.boundingBox()
  await ctx.page.mouse.move(crumpleBox.x + crumpleBox.width / 2, crumpleBox.y + crumpleBox.height / 2)
  await ctx.page.mouse.down()
  await ctx.page.waitForFunction(() => window.__flight?.flight.current?.mode === 'crumple')
  await ctx.page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await ctx.page.mouse.up()
  await ctx.page.waitForFunction(() => !window.__flight && document.querySelectorAll('.l14-slot').length === 8)
  await erase(ctx, 7)
  if (await ctx.page.$$eval('.l14-slot', elements => elements.some(element => element.getAnimations().some(animation => animation.playState === 'running')))) problems.push('flight: reduced-motion deletion animated layout')
}

// Liftoff, landing, held-card rendering and the crumple shadow belong to
// gate:gpu-flight-handoff.
export async function walkFlight(ctx) {
  await deleteCards(ctx)
  await moveWithKeyboard(ctx)
  await followReducedMotion(ctx)
}
