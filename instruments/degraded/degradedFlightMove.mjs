// Flight degraded-fallback Move checks — the Move panel and keyboard carries
// on the native path: overriding a Move, carry keys, a still press, and when
// an open Move closes. checkDegradedFlight in degradedFlight.mjs runs them.

// An open Move closes when the press that found it open ends, after the
// release has been handled: a carry dropped then lands in the slot the hand
// saw, before the panel's height left. A press that found Move closed does
// not close it once a key opens it.
export async function checkFlightMoveDismissal({ page, settle, note }) {
  const order = () => page.$$eval('[data-col]', columns => columns.map(column => [...column.querySelectorAll('[data-card]')].map(card => card.dataset.card)))
  const queue = async () => (await order())[0]
  await page.reload({ waitUntil: 'load' })
  await page.waitForFunction(() => document.querySelectorAll('.l14-slot').length === 8)
  await page.evaluate(() => document.fonts.ready)
  await page.click('.l14-card[data-card="c1"] .l14-move summary')
  await page.waitForSelector('.l14-card[data-card="c1"] .l14-move[open]')
  const before = await queue()
  await page.$eval('.l14-card[data-card="c4"]', element => element.scrollIntoView({ block: 'end', behavior: 'instant' }))
  const grabAt = await page.$eval('.l14-card[data-card="c4"] h3', element => {
    const box = element.getBoundingClientRect()
    return { x: box.left + 20, y: box.top + box.height / 2 }
  })
  const target = await page.$eval('.l14-card[data-card="c2"]', element => {
    const box = element.getBoundingClientRect()
    return { x: box.left + 20, y: box.top + box.height * 0.3 }
  })
  await page.mouse.move(grabAt.x, grabAt.y)
  await page.mouse.down()
  await page.mouse.move(target.x, target.y, { steps: 12 })
  // Hold just above the midpoint of the card below the carried one: the
  // panel's height closing early would put the hand past that midpoint.
  const nextBelow = await page.$eval('.l14-card.l14-carrying', card => {
    const below = card.closest('.l14-slot')?.nextElementSibling?.querySelector('.l14-card')
    if (!below) return null
    const box = below.getBoundingClientRect()
    return { x: box.left + 20, y: box.top + box.height * 0.4 }
  }).catch(() => null)
  if (nextBelow) await page.mouse.move(nextBelow.x, nextBelow.y, { steps: 3 })
  const beforeRelease = await queue()
  const carrying = await page.$eval('.l14-board', board => board.querySelector('.l14-carrying')?.dataset.card ?? 'none')
  await page.mouse.up()
  await page.waitForFunction(() => !document.querySelector('.l14-card[data-card="c1"] .l14-move').open, { timeout: 1_000 }).catch(() => {})
  const after = await queue()
  if (JSON.stringify(beforeRelease) === JSON.stringify(before)) note(`flight: a carry over the upper part of c2 never moved c4 (${JSON.stringify(before)}, carrying ${carrying}, pointer at ${JSON.stringify(target)}), so a drop with Move open was not checked`)
  else if (JSON.stringify(after) !== JSON.stringify(beforeRelease)) note(`flight: releasing a carry with Move open dropped it somewhere the hand did not see (${JSON.stringify(beforeRelease)} became ${JSON.stringify(after)})`)

  await page.reload({ waitUntil: 'load' })
  await page.waitForFunction(() => document.querySelectorAll('.l14-slot').length === 8)
  await page.focus('.l14-card[data-card="c1"] .l14-move summary')
  const pressAt = await page.$eval('.l14-card[data-card="c2"] h3', element => {
    const box = element.getBoundingClientRect()
    return { x: box.left + 20, y: box.top + box.height / 2 }
  })
  await page.mouse.move(pressAt.x, pressAt.y)
  await page.mouse.down()
  await page.keyboard.press('Space')
  const opened = await page.waitForSelector('.l14-card[data-card="c1"] .l14-move[open]', { timeout: 1_000 }).then(() => true, () => false)
  await page.mouse.up()
  await new Promise(resolve => setTimeout(resolve, 100))
  const stillOpen = await page.$eval('.l14-card[data-card="c1"] .l14-move', element => element.open)
  if (!opened) note('flight: Space on a focused Move did not open it during a press, so a press older than the panel was not checked')
  else if (!stillOpen) note('flight: the release of a press made while Move was closed closed it after a key opened it')
  await page.keyboard.press('Escape')
  await settle('flight')
}

// A press that never travels the 6 px drag distance moves no card, even
// slowly and even when it drifts into the next column's drop zone.
export async function checkFlightStillPress({ page, settle, note }) {
  await page.reload({ waitUntil: 'load' })
  await page.waitForFunction(() => document.querySelectorAll('.l14-slot').length === 8)
  const order = () => page.$$eval('[data-col]', columns => columns.map(column => [...column.querySelectorAll('[data-card]')].map(card => card.dataset.card)))
  const before = await order()
  const press = await page.$eval('[data-col="today"] .l14-card', element => {
    const box = element.getBoundingClientRect()
    return { x: box.left + 2, y: box.top + box.height / 2 }
  })
  await page.mouse.move(press.x, press.y)
  await page.mouse.down()
  await page.mouse.move(press.x - 5, press.y, { steps: 5 })
  // A key during the press means it is no tap, and must not count as travel.
  await page.keyboard.press('Shift')
  await new Promise(resolve => setTimeout(resolve, 400))
  const exercised = await page.evaluate(x => {
    const queue = document.querySelector('[data-col="queue"] ul')?.getBoundingClientRect()
    return Boolean(document.querySelector('.l14-carrying')) && queue !== undefined && x <= queue.right + 24
  }, press.x - 5)
  await page.mouse.up()
  const after = await order()
  if (!exercised) note('flight: the still press did not carry a card to a point Queue would take, so the 6 px rule was not checked')
  else if (JSON.stringify(after) !== JSON.stringify(before)) note(`flight: a press that moved 5 px reordered the board (${JSON.stringify(before)} became ${JSON.stringify(after)})`)
  await settle('flight')
}

// While the hand carries a card, a key delete is refused and Escape lets go,
// as both are for a card in flight.
export async function checkFlightCarryKeys({ page, settle, note }) {
  await page.reload({ waitUntil: 'load' })
  await page.waitForFunction(() => document.querySelectorAll('.l14-slot').length === 8)
  const order = () => page.$$eval('[data-col]', columns => columns.map(column => [...column.querySelectorAll('[data-card]')].map(card => card.dataset.card)))
  const grabAt = await page.$eval('.l14-card[data-card="c1"] h3', element => {
    const box = element.getBoundingClientRect()
    return { x: box.left + 20, y: box.top + 20 }
  })
  await page.mouse.move(grabAt.x, grabAt.y)
  await page.mouse.down()
  await page.mouse.move(grabAt.x + 20, grabAt.y + 20, { steps: 3 })
  if (!await page.$('.l14-card.l14-carrying')) {
    note('flight: a press and drag did not start the carry, so keys during a carry were not checked')
    await page.mouse.up()
    return
  }
  // The hand keeps the grabbing cursor over another card's controls and
  // past the board's edge.
  const cursors = await page.evaluate(() => ({
    control: getComputedStyle(document.querySelector('.l14-card[data-card="c2"] .l14-del')).cursor,
    page: getComputedStyle(document.body).cursor,
  }))
  if (cursors.control !== 'grabbing' || cursors.page !== 'grabbing') note(`flight: a carry lost the grabbing cursor (${JSON.stringify(cursors)})`)
  await page.$eval('.l14-card[data-card="c2"] .l14-del', element => element.focus())
  await page.keyboard.press('Enter')
  const cardsDuringCarry = await page.$$eval('.l14-card', els => els.length)
  if (cardsDuringCarry !== 8) note(`flight: a key delete during a carry deleted a card (${cardsDuringCarry} left)`)
  if (!await page.$('.l14-card[data-card="c1"].l14-carrying')) {
    note('flight: a key delete during a carry ended the carry, so Escape was not checked')
    await page.mouse.up()
    return
  }
  await page.keyboard.press('Escape')
  const atEscape = await order()
  const carrying = Boolean(await page.$('.l14-card.l14-carrying'))
  await page.mouse.move(grabAt.x + 650, grabAt.y + 100, { steps: 5 })
  await page.mouse.up()
  const afterPointer = await order()
  if (carrying) note('flight: Escape did not end the carry')
  if (JSON.stringify(atEscape) !== JSON.stringify(afterPointer)) note(`flight: the pointer kept moving the card after Escape (${JSON.stringify(atEscape)} became ${JSON.stringify(afterPointer)})`)
  await settle('flight')
}

export async function checkFlightMoveOverride({ page, settle, note }) {
  for (const requestedCard of ['c1', 'c2']) {
    await page.reload({ waitUntil: 'load' })
    await page.waitForFunction(() => document.querySelectorAll('.l14-slot').length === 8)
    await page.evaluate(() => document.fonts.ready)
    for (let tab = 0; tab < 12; tab++) {
      await page.keyboard.press('Tab')
      if (await page.$eval(`.l14-card[data-card="${requestedCard}"] .l14-move summary`, element => element === document.activeElement)) break
    }
    if (!await page.$eval(`.l14-card[data-card="${requestedCard}"] .l14-move summary`, element => element === document.activeElement)) throw new Error(`flight: Tab did not reach ${requestedCard} Move`)
    const grabAt = await page.$eval('.l14-card[data-card="c1"] h3', element => {
      const box = element.getBoundingClientRect()
      return { x: box.left + 20, y: box.top + 20 }
    })
    await page.mouse.move(grabAt.x, grabAt.y)
    await page.mouse.down()
    await page.mouse.move(grabAt.x + 20, grabAt.y + 20, { steps: 3 })
    await page.keyboard.press('Space')
    await page.keyboard.press('Tab')
    await page.keyboard.type('t')
    await page.keyboard.press('Tab')
    await page.keyboard.type('5')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await page.waitForFunction(id => document.querySelector('[data-col="today"] .l14-slot:last-child .l14-card')?.dataset.card === id, {}, requestedCard)
    const resting = await page.$eval('.l14-card[data-card="c1"]', element => {
      const card = element.getBoundingClientRect()
      const slot = element.closest('.l14-slot').getBoundingClientRect()
      return Math.hypot(card.left - slot.left, card.top - slot.top) < 1
    })
    if (!resting) note(`flight: Move for ${requestedCard} left the native carry under the pointer`)
    const committed = await page.$$eval('[data-col]', columns => columns.map(column => [...column.querySelectorAll('[data-card]')].map(card => card.dataset.card)))
    await page.mouse.move(grabAt.x + 50, grabAt.y + 20, { steps: 3 })
    await page.mouse.up()
    const afterPointer = await page.$$eval('[data-col]', columns => columns.map(column => [...column.querySelectorAll('[data-card]')].map(card => card.dataset.card)))
    if (JSON.stringify(committed) !== JSON.stringify(afterPointer)) note(`flight: pointer movement overrode Move for ${requestedCard}`)
  }
  await settle('flight')
}
