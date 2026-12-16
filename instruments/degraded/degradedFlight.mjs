// Flight degraded-fallback check: board reorder, keyboard Move, drag drift, and delete.

import { waitForFlightBoardAtRest } from '../flightBoard.mjs'
import { checkFlightCarryKeys, checkFlightMoveDismissal, checkFlightMoveOverride, checkFlightStillPress } from './degradedFlightMove.mjs'

export async function checkDegradedFlight({ go, currentPage, centre, dragSteps, settle, sleep, note }) {
  await go('flight', '.l14-card')
  const page = currentPage()
  const order = () =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll('[data-col]')].map((col) => [
          col.dataset.col,
          [...col.querySelectorAll('.l14-card')].map((c) => c.dataset.card),
        ]),
      ),
    )
  const unchangedFlight = await order()
  await otherButtonsChangeNothing({ page, centre, order, unchangedFlight, note })
  if (!await slideOffDeletesNothing({ page, centre, sleep, order, unchangedFlight })) {
    note('flight: a press that slid off the ✕ before its release deleted the card, so the rest of Flight was not checked')
    return
  }
  const moveCardId = unchangedFlight.queue[0]
  const moveSelector = `.l14-card[data-card="${moveCardId}"]`
  const originalNote = await page.$(`${moveSelector} .l14-note`)
  await originalNote.focus()
  await originalNote.evaluate((element) => element.select())
  await page.keyboard.type('Retain this note')
  await page.focus(`${moveSelector} .l14-move summary`)
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await page.keyboard.type('t')
  await page.keyboard.press('Tab')
  await page.keyboard.type('5')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await page.waitForFunction(id => document.querySelector('[data-col="today"] .l14-slot:last-child .l14-card')?.dataset.card === id, {}, moveCardId)
  await page.waitForFunction(id => {
    const control = document.querySelector(`.l14-card[data-card="${id}"] .l14-move summary`)
    if (!control) return false
    const box = control.getBoundingClientRect()
    return control === document.activeElement && box.top >= 0 && box.bottom <= innerHeight && !control.closest('.l14-slot').getAnimations().some(animation => animation.playState === 'running')
  }, {}, moveCardId)
  if (!await page.$eval(`${moveSelector} .l14-move summary`, element => element === document.activeElement)) note('flight: keyboard move did not retain focus on the moved card')
  if (!await originalNote.evaluate(element => element.isConnected && element.value === 'Retain this note')) note('flight: keyboard move replaced or reset the note field')
  const announcement = await page.$eval('.l14 [role="status"]', element => element.textContent)
  if (!announcement.includes('Today') || !announcement.includes('5')) note(`flight: move result was not announced: ${announcement}`)
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Escape')
  if (!await page.$eval(`${moveSelector} .l14-move`, element => !element.open && document.activeElement === element.querySelector('summary'))) note('flight: Escape did not close Move and restore focus')
  await page.keyboard.press('Space')
  await page.click('[data-col="queue"] h2')
  if (!await page.waitForFunction(selector => !document.querySelector(selector).open, { timeout: 1_000 }, `${moveSelector} .l14-move`).then(() => true, () => false)) note('flight: outside press did not close Move')
  await waitForFlightBoardAtRest(page)
  const flightBefore = await order()
  const held = flightBefore.queue[0]
  const grab = await page.evaluate(() => {
    const el = document.querySelector('[data-col="queue"] .l14-card h3')
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  })
  const cardBox = await page.evaluate(() => {
    const r = document.querySelector('[data-col="queue"] .l14-card').getBoundingClientRect()
    return { left: Math.round(r.left), top: Math.round(r.top) }
  })
  const grabOffset = { x: grab.x - cardBox.left, y: grab.y - cardBox.top }
  const target = await page.evaluate(() => {
    const r = document.querySelector('[data-col="today"] ul').getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height * 0.55) }
  })
  await page.evaluate(() => {
    window.__degradedFlightPointerdown = null
    window.addEventListener('pointerdown', event => {
      const card = event.target instanceof Element ? event.target.closest('.l14-card') : null
      window.__degradedFlightPointerdown = {
        card: card?.dataset.card ?? null,
        x: event.clientX,
        y: event.clientY,
        box: card?.getBoundingClientRect().toJSON(),
        fonts: document.fonts.status,
        scroll: document.querySelector('.l14').scrollTop,
        timelineTime: document.timeline.currentTime,
      }
    }, { capture: true, once: true })
  })
  const drift = []
  const carrySamples = []
  const midOrders = []
  await dragSteps(grab, target, 10, async (i, x, y) => {
    const at = await page.evaluate(
      (id) => {
        const el = document.querySelector(`.l14-card[data-card="${id}"]`)
        if (!el) return null
        const r = el.getBoundingClientRect()
        const slot = el.closest('.l14-slot')
        return {
          left: Math.round(r.left), top: Math.round(r.top), height: r.height,
          headingHeight: el.querySelector('h3').getBoundingClientRect().height,
          fonts: document.fonts.status,
          scroll: document.querySelector('.l14').scrollTop,
          cardTransform: getComputedStyle(el).transform,
          slotTransform: getComputedStyle(slot).transform,
          timelineTime: document.timeline.currentTime,
          observedAt: performance.now(),
        }
      },
      held,
    )
    if (!at) {
      drift.push(Infinity)
      return
    }
    const error = Math.hypot(x - at.left - grabOffset.x, y - at.top - grabOffset.y)
    drift.push(error)
    carrySamples.push({ step: i, pointer: { x, y }, drift: error, ...at })
    // Sampled BEFORE the release: committing the whole reorder on pointerup
    // produces the same final board while hiding a frozen drag.
    if (i < 10) midOrders.push(JSON.stringify(await order()))
  })
  const flightAfter = await order()
  const pointerdown = await page.evaluate(() => window.__degradedFlightPointerdown)
  if (pointerdown?.card !== held) note(`flight: carry pressed ${pointerdown?.card ?? 'no card'}, expected ${held}: ${JSON.stringify(pointerdown)}`)
  const cardIds = board => Object.values(board).flat().sort()
  if (JSON.stringify(cardIds(flightAfter)) !== JSON.stringify(cardIds(flightBefore))) {
    note('flight: carrying a card lost or duplicated a board item')
  }
  const start = JSON.stringify(flightBefore)
  if (start === JSON.stringify(flightAfter)) {
    note(`flight: a cross-column carry committed no reorder (${JSON.stringify(flightAfter)})`)
  }
  if (!flightAfter.today.includes(held)) {
    note(`flight: ${held} was carried into today and is not there (${JSON.stringify(flightAfter)})`)
  }
  if (!midOrders.some((sample) => sample !== start)) {
    note('flight: the board never reflowed under the hand — the reorder waited for the release')
  }
  const worstDrift = Math.max(...drift)
  if (!(worstDrift <= 4)) {
    note(`flight: the carried card left the hand — worst drift ${worstDrift.toFixed(1)}px; grab offset ${JSON.stringify(grabOffset)}; press ${JSON.stringify(pointerdown)}; samples ${JSON.stringify(carrySamples)}`)
  }
  const cardsBefore = await page.$$eval('.l14-card', (els) => els.length)
  await waitForFlightBoardAtRest(page)
  const deleteAt = await centre('.l14-card [aria-label^="Delete"], .l14-card [data-nodrag] button')
  if (deleteAt) {
    await page.mouse.click(deleteAt.x, deleteAt.y)
    await sleep(600)
    const cardsAfter = await page.$$eval('.l14-card', (els) => els.length)
    if (cardsAfter !== cardsBefore - 1) {
      note(`flight: delete left ${cardsAfter} cards, expected ${cardsBefore - 1}`)
    }
  } else {
    note('flight: no delete control found')
  }
  await checkFlightMoveOverride({ page, settle, note })
  await checkFlightCarryKeys({ page, settle, note })
  await checkFlightStillPress({ page, settle, note })
  await checkFlightMoveDismissal({ page, settle, note })
  await checkFlightEdgeScroll({ page, settle, note })
}

// A card carried to the bottom edge scrolls the board under it, and the card
// takes the slot now under the still hand. The window is made short so the
// board has room to scroll and the hand reaches the edge over Queue's upper
// cards, where c1 still has later places to take.
async function checkFlightEdgeScroll({ page, settle, note }) {
  await page.reload({ waitUntil: 'load' })
  await page.waitForFunction(() => document.querySelectorAll('.l14-slot').length === 8)
  await page.setViewport({ width: 1200, height: 360, deviceScaleFactor: 1 })
  try {
    await waitForFlightBoardAtRest(page)
    const from = await page.$eval('.l14-card[data-card="c1"] h3', (element) => {
      const box = element.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })
    const boardEnd = await page.$eval('.l14', (scroller) => scroller.scrollHeight - scroller.clientHeight)
    const hand = { x: from.x, y: 360 - 8 }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(hand.x, hand.y, { steps: 12 })
    const place = () => ({
      scrolled: document.querySelector('.l14').scrollTop,
      rank: [...document.querySelectorAll('[data-col="queue"] .l14-card')].findIndex((card) => card.dataset.card === 'c1'),
      top: document.querySelector('.l14-card[data-card="c1"]').getBoundingClientRect().top,
    })
    const atEdge = await page.evaluate(place)
    const tops = []
    for (let sample = 0; sample < 12; sample++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      tops.push((await page.evaluate(place)).top - atEdge.top)
    }
    const held = await page.evaluate(place)
    const drift = Math.round(tops.reduce((worst, top) => (Math.abs(top) > Math.abs(worst) ? top : worst), 0))
    const end = await page.waitForFunction(() => {
      const scroller = document.querySelector('.l14')
      const now = performance.now()
      if (scroller.scrollTop !== window.__edgeAt) {
        window.__edgeAt = scroller.scrollTop
        window.__edgeSince = now
      }
      return now - window.__edgeSince >= 300 && { scrolled: scroller.scrollTop }
    }, { timeout: 4_000, polling: 50 }).then((handle) => handle.jsonValue(), () => page.evaluate(() => ({ scrolled: document.querySelector('.l14').scrollTop, moving: true })))
    await page.mouse.up()
    await new Promise((resolve) => setTimeout(resolve, 100))
    const released = await page.evaluate(() => document.querySelector('.l14').scrollTop)
    const scrolled = held.scrolled - atEdge.scrolled
    if (atEdge.rank < 0 || atEdge.rank === 3) note(`flight: c1 was at place ${atEdge.rank + 1} in Queue when the carry reached the bottom edge, so the edge scroll was not checked`)
    else if (scrolled < 200) note(`flight: a carry held at the bottom edge for 1.2 s scrolled the board ${scrolled} px`)
    else if (held.rank === atEdge.rank) note(`flight: the board scrolled ${scrolled} px under a carry at the bottom edge, but c1 kept its place ${atEdge.rank + 1} in Queue`)
    else if (held.rank < atEdge.rank) note(`flight: the board scrolled ${scrolled} px under a carry at the bottom edge, and c1 went from place ${atEdge.rank + 1} to ${held.rank + 1} in Queue`)
    else if (Math.abs(drift) > 4) note(`flight: the board scrolled under a carry at the bottom edge, but c1 drifted ${drift} px from under the still hand`)
    else if (end.scrolled > boardEnd + 1) note(`flight: a carry held at the bottom edge scrolled the board to ${end.scrolled} px, past the board's end at ${boardEnd} px${end.moving ? ', and was still scrolling after 4 s' : ''}`)
    else if (end.moving || end.scrolled < boardEnd - 1) note(`flight: a carry held at the bottom edge stopped the board at ${end.scrolled} px, short of its end at ${boardEnd} px${end.moving ? ', still moving after 4 s' : ''}`)
    else if (Math.abs(released - end.scrolled) > 1) note(`flight: the board jumped from ${end.scrolled} to ${released} px when the carry at its edge let go`)
  } finally {
    await page.setViewport({ width: 1200, height: 820, deviceScaleFactor: 1 })
  }
  await settle('flight')
}

// Without a renderer a delete commits at the ✕'s click, so a press that
// slides off the ✕ before its release deletes nothing (WCAG 2.5.2).
async function slideOffDeletesNothing({ page, centre, sleep, order, unchangedFlight }) {
  const deletion = await centre('.l14-card .l14-del')
  await page.mouse.move(deletion.x, deletion.y)
  await page.mouse.down()
  await page.mouse.move(deletion.x - 60, deletion.y + 60, { steps: 4 })
  await page.mouse.up()
  await sleep(400)
  return JSON.stringify(await order()) === JSON.stringify(unchangedFlight)
}

async function otherButtonsChangeNothing({ page, centre, order, unchangedFlight, note }) {
  for (const button of ['right', 'middle']) {
    const deletion = await centre('.l14-card .l14-del')
    await page.mouse.click(deletion.x, deletion.y, { button })
    const title = await centre('[data-col="queue"] .l14-card h3')
    await page.mouse.move(title.x, title.y)
    await page.mouse.down({ button })
    await page.mouse.move(title.x + 650, title.y + 100, { steps: 5 })
    await page.mouse.up({ button })
    if (JSON.stringify(await order()) !== JSON.stringify(unchangedFlight)) note(`flight: ${button} press deleted or moved a card`)
  }
}
