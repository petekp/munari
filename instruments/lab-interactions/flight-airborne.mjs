// Flight's airborne cases for gate:lab-interactions: two cards in the air at
// once and which one takes a press where they overlap, a press outside a
// floating card, a floating card's ✕, and a card the scene refuses.
// Each reads the page's own markers (.l14-*, data-col, data-card and
// window.__flight, whose `flights` map holds every airborne card's flight).

import { waitForFlightBoardAtRest, waitForFloatAtRest } from '../flightBoard.mjs'
import { centerOf, columnOf } from './flight-aim.mjs'

// Each card flies on its own: a drag during another card's crumple lifts the
// dragged card and drops it.
export async function twoCardsAirborne(ctx) {
  const { go, problems } = ctx
  await go('flight')
  await waitForFlightBoardAtRest(ctx.page)
  const dragged = await ctx.page.$eval('[data-col="today"] .l14-card', (element) => element.dataset.card)
  const from = await centerOf(ctx.page, `.l14-card[data-card="${dragged}"] h3`)
  const to = await ctx.page.$eval('[data-col="queue"] ul', (element) => {
    const box = element.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + 20 }
  })
  await ctx.page.$eval('.l14-card[data-card="c1"] .l14-del', (element) => element.focus())
  await ctx.page.keyboard.press('Enter')
  const crumpling = await ctx.page.waitForFunction(() => window.__flight?.flights.get('c1')?.mode === 'crumple', { timeout: 5_000 }).then(() => true, () => false)
  if (!crumpling) {
    problems.push('flight: a keyboard delete did not crumple c1, so two cards in the air were not exercised')
    return
  }
  await ctx.page.mouse.move(from.x, from.y)
  await ctx.page.mouse.down()
  await ctx.page.mouse.move(from.x - 20, from.y + 20, { steps: 4 })
  const both = await ctx.page.waitForFunction((id) => {
    const flights = window.__flight?.flights
    return flights?.get('c1')?.mode === 'crumple' && flights?.get(id)?.mode === 'held'
  }, { timeout: 2_000 }, dragged).then(() => true, () => false)
  await ctx.page.mouse.move(to.x, to.y, { steps: 8 })
  await ctx.page.mouse.up()
  const settled = await ctx.page.waitForFunction(() => !window.__flight && document.querySelectorAll('.l14-slot').length === 7, { timeout: 10_000 }).then(() => true, () => false)
  await waitForFlightBoardAtRest(ctx.page)
  const column = await columnOf(ctx.page, dragged)
  if (!both) problems.push(`flight: a drag on ${dragged} during c1's crumple did not lift it, so one card in the air blocked another`)
  if (!settled) problems.push('flight: with two cards in the air, the crumpled card was not deleted or a flight never ended')
  if (both && column !== 'queue') problems.push(`flight: ${dragged}, dragged to Queue during another card's crumple, landed in ${column}`)
}

const SHORT_VIEWPORT_PX = 600

// The card the hand touched last draws over another where they overlap, and
// a press there reaches it. Two fingers hold Queue's first two cards in the
// air at one altitude, the lower card taken first, each grown about its
// finger so the upper card's bottom edge overlaps the lower card's top edge.
// A third finger presses the middle of that overlap. At one depth the card
// registered later, the lower one, would draw on top and take the press.
// A touch lifts a card only from its title, so the fingers sit at the
// title's far edges. At 820 px tall the cards grow 1.10× and overlap 7.6 px
// (1200 px wide, 2026-12-16); at 600 px they grow 1.14×, about 19 px.
export async function stackedCardTakesPress(ctx) {
  const { go, problems } = ctx
  await go('flight', { hasTouch: true })
  await ctx.page.setViewport({ width: 1200, height: SHORT_VIEWPORT_PX, deviceScaleFactor: 1, hasTouch: true })
  await ctx.page.waitForFunction((height) => window.innerHeight === height, {}, SHORT_VIEWPORT_PX)
  await waitForFlightBoardAtRest(ctx.page)
  const layout = await ctx.page.evaluate((fov) => {
    const [upper, lower] = [...document.querySelectorAll('[data-col="queue"] .l14-slot .l14-card')].slice(0, 2)
    const canvas = document.querySelector('.l14 canvas')
    const box = (element) => element.getBoundingClientRect()
    return {
      upper: { id: upper.dataset.card, box: box(upper).toJSON(), title: box(upper.querySelector('h3')).toJSON() },
      lower: { id: lower.dataset.card, box: box(lower).toJSON(), title: box(lower.querySelector('h3')).toJSON() },
      cameraZ: canvas ? canvas.getBoundingClientRect().height / 2 / Math.tan((fov / 2) * Math.PI / 180) : null,
    }
  }, 42)
  if (!layout.cameraZ) {
    problems.push('flight: no scene canvas, so a press where two cards overlap was not checked')
    return
  }
  const grown = layout.cameraZ / (layout.cameraZ - 96)
  const x = layout.upper.box.x + layout.upper.box.width / 2
  const fingers = [
    { id: 0, x, y: layout.lower.title.bottom - 3 },
    { id: 1, x, y: layout.upper.title.top + 3 },
  ]
  const shift = 18
  const upperBottom = fingers[1].y + (layout.upper.box.bottom - fingers[1].y) * grown
  const lowerTop = fingers[0].y - (fingers[0].y - layout.lower.box.top) * grown
  if (!(upperBottom - lowerTop > 8)) {
    problems.push(`flight: Queue's first two cards would overlap by ${(upperBottom - lowerTop).toFixed(1)} px in the air, so a press where they overlap was not checked`)
    return
  }
  const cdp = await ctx.page.createCDPSession()
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  const down = []
  for (const finger of fingers) {
    down.push(finger)
    await touch('touchStart', down)
    for (let step = 1; step <= 3; step++) {
      finger.x += shift / 3
      await touch('touchMove', down)
      await new Promise((resolve) => setTimeout(resolve, 16))
    }
  }
  const held = await ctx.page.waitForFunction((ids) => ids.every((id) => {
    const f = window.__flight?.flights.get(id)
    return f?.mode === 'held' && f.lift >= 1 && Math.abs(f.plate.p.z - 96) < 1
  }), { timeout: 5_000 }, [layout.upper.id, layout.lower.id]).then(() => true, () => false)
  await new Promise((resolve) => setTimeout(resolve, 400))
  await ctx.page.evaluate(() => {
    window.__overlapPress = null
    window.addEventListener('pointerdown', (event) => {
      if (!event.isTrusted && window.__overlapPress === null) window.__overlapPress = event.target.closest?.('[data-card]')?.dataset.card ?? 'none'
    }, { capture: true, once: false })
  })
  const press = { id: 2, x: x + shift, y: (upperBottom + lowerTop) / 2 }
  await touch('touchStart', [...fingers, press])
  await new Promise((resolve) => setTimeout(resolve, 100))
  const pressed = await ctx.page.evaluate(() => window.__overlapPress)
  await touch('touchEnd', fingers)
  await touch('touchEnd', [])
  await ctx.page.waitForFunction(() => !window.__flight, { timeout: 5_000 }).catch(() => {})
  await waitForFlightBoardAtRest(ctx.page)
  if (!held) problems.push(`flight: two fingers did not hold ${layout.upper.id} and ${layout.lower.id} at altitude, so a press where they overlap was not checked`)
  else if (pressed === null || pressed === 'none') problems.push(`flight: a press where ${layout.upper.id} and ${layout.lower.id} overlap reached neither card (${pressed}), so their stacking was not checked`)
  else if (pressed !== layout.upper.id) problems.push(`flight: ${pressed} took the press where they overlap, not ${layout.upper.id}, the card the hand touched last`)
}

// A press outside a floating card lands it and does nothing else: the press
// on another card's ✕ deletes nothing, and the click that follows a press on
// its Done box leaves it as it was. The other card sits in the other column,
// clear of the floating card's grown footprint.
export function outsidePressLandsFloat(ctx) {
  return outsidePress(ctx, 'mouse')
}

// The same by finger. A touch's click comes in a task after its release, so
// this is the case that shows the click is held back long enough.
export function touchOutsidePressLandsFloat(ctx) {
  return outsidePress(ctx, 'touch')
}

async function outsidePress(ctx, pointer) {
  const { go, problems } = ctx
  const by = pointer === 'touch' ? ' by touch' : ''
  for (const target of ['.l14-del', '.l14-check input']) {
    await go('flight', { hasTouch: pointer === 'touch' })
    await waitForFlightBoardAtRest(ctx.page)
    const cdp = pointer === 'touch' ? await ctx.page.createCDPSession() : null
    const tap = async ({ x, y }) => {
      if (!cdp) return ctx.page.mouse.click(x, y)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 0, x, y }] })
      await new Promise((resolve) => setTimeout(resolve, 50))
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    const other = await ctx.page.$eval('[data-col="today"] .l14-card', (element) => element.dataset.card)
    const card = `.l14-card[data-card="${other}"]`
    const press = await ctx.page.$eval(`${card} ${target}`, (element) => {
      const box = (element.closest('label') ?? element).getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })
    const checkedBefore = await ctx.page.$eval(`${card} .l14-check input`, (element) => element.checked)
    await tap(await centerOf(ctx.page, '.l14-card[data-card="c1"] h3'))
    if (!await waitForFloatAtRest(ctx.page)) {
      problems.push(`flight: a tap${by} did not float c1, so a press on ${other}'s ${target} outside it was not checked`)
      continue
    }
    await ctx.page.evaluate((id) => {
      window.__otherAirborne = false
      window.__otherWatchDone = false
      const watch = () => {
        if (window.__flight?.flights.has(id)) window.__otherAirborne = true
        if (!window.__otherWatchDone) requestAnimationFrame(watch)
      }
      requestAnimationFrame(watch)
    }, other)
    await tap(press)
    const landed = await ctx.page.waitForFunction(() => !window.__flight?.flights.has('c1'), { timeout: 5_000 }).then(() => true, () => false)
    await new Promise((resolve) => setTimeout(resolve, 500))
    const after = await ctx.page.evaluate((card) => {
      window.__otherWatchDone = true
      return {
        slots: document.querySelectorAll('.l14-slot').length,
        airborne: window.__otherAirborne,
        checked: document.querySelector(`${card} .l14-check input`)?.checked,
      }
    }, card)
    await waitForFlightBoardAtRest(ctx.page)
    if (!landed) problems.push(`flight: a press${by} on ${other}'s ${target} outside the floating c1 did not land it`)
    if (after.airborne || after.slots !== 8) problems.push(`flight: a press${by} outside a floating card acted on ${other}'s ${target} (airborne ${after.airborne}, ${after.slots} cards)`)
    if (after.checked !== checkedBefore) problems.push(`flight: a press${by} outside a floating card let its click toggle ${other}'s Done`)
  }
}

// A floating card's ✕ deletes on a click, and a press on it that drags the
// card before the sheet balls up keeps it. The scene draws the floating card,
// so its ✕ gets the library's relayed press and click, not the browser's. The
// ✕'s place on screen is its offset from the card's centre, carried to the
// plate's position and magnified by the scene camera's scale at its height.
export async function floatingDeleteCallOff(ctx) {
  const { go, problems } = ctx
  await go('flight')
  const { page } = ctx
  await waitForFlightBoardAtRest(page)
  const floatC1 = async () => {
    const at = await page.$eval('.l14-card[data-card="c1"]', (card) => {
      const box = card.getBoundingClientRect()
      const del = card.querySelector('.l14-del').getBoundingClientRect()
      return { cx: box.x + box.width / 2, cy: box.y + box.height / 2, x: del.x + del.width / 2, y: del.y + del.height / 2 }
    })
    await page.click('.l14-card[data-card="c1"] h3')
    if (!await waitForFloatAtRest(page)) return null
    return page.evaluate(({ fov, offset }) => {
      const scene = [...document.querySelectorAll('.l14 canvas')].map((canvas) => canvas.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]
      const cameraZ = scene.height / 2 / Math.tan((fov / 2) * Math.PI / 180)
      const p = window.__flight.flight.current.plate.p
      const scale = cameraZ / (cameraZ - p.z)
      return {
        x: scene.x + scene.width / 2 + (p.x + offset.x) * scale,
        y: scene.y + scene.height / 2 - (p.y - offset.y) * scale,
      }
    }, { fov: 42, offset: { x: at.x - at.cx, y: at.y - at.cy } })
  }
  const deletion = await floatC1()
  if (!deletion) {
    problems.push('flight: a tap never floated c1 to rest, so its ✕ was not checked')
    return
  }
  await page.$eval('.l14-card[data-card="c1"] .l14-del', (element) => {
    window.__relayedClicks = 0
    element.addEventListener('click', (event) => { if (!event.isTrusted) window.__relayedClicks += 1 }, true)
  })
  await page.mouse.move(deletion.x, deletion.y)
  await page.mouse.down()
  const crushing = await page.waitForFunction(() => (window.__flight?.flights.get('c1')?.crumpleT ?? 0) > 0.2, { timeout: 2_000 }).then(() => true, () => false)
  await page.mouse.move(deletion.x + 40, deletion.y + 30, { steps: 6 })
  await new Promise((resolve) => setTimeout(resolve, 120))
  const crumpleT = await page.evaluate(() => window.__flight?.flights.get('c1')?.crumpleT ?? 0)
  await page.mouse.up()
  if (!crushing) {
    const state = await page.evaluate(() => {
      const f = window.__flight?.flights.get('c1')
      return f ? `mode ${f.mode}, crumpleT ${f.crumpleT.toFixed(2)}` : 'not airborne'
    })
    problems.push(`flight: a press on the floating c1's ✕ at (${Math.round(deletion.x)}, ${Math.round(deletion.y)}) never crushed it (${state}), so a slide off it was not checked`)
    await page.keyboard.press('Escape')
    return
  }
  if (crumpleT >= 0.6) problems.push(`flight: the press on the floating c1's ✕ reached crumpleT ${crumpleT.toFixed(2)} s, too close to the 0.62 s crush for a slide off it to count`)
  await page.waitForFunction(() => !window.__flight?.flights.size, { timeout: 5_000 }).catch(() => {})
  await waitForFlightBoardAtRest(page)
  if (!await page.$('.l14-card[data-card="c1"]')) {
    problems.push('flight: a press that dragged the floating c1 off before it balled up deleted it')
    return
  }
  if (!await page.evaluate(() => window.__relayedClicks)) {
    problems.push('flight: the relayed click never reached the floating c1\'s ✕, so a call-off after it was not checked')
    return
  }
  const again = await floatC1()
  if (!again) {
    problems.push('flight: a tap never floated c1 to rest a second time, so a click on its ✕ was not checked')
    return
  }
  await page.$eval('.l14-card[data-card="c1"] .l14-del', (element) => {
    window.__deletePresses = 0
    element.addEventListener('pointerdown', () => { window.__deletePresses += 1 }, true)
  })
  await page.mouse.click(again.x, again.y)
  const deleted = await page.waitForFunction(() => !document.querySelector('.l14-card[data-card="c1"]'), { timeout: 5_000 }).then(() => true, () => false)
  if (!deleted && !await page.evaluate(() => window.__deletePresses)) problems.push('flight: a click on the floating c1\'s ✕ never reached it, so the click was not checked')
  else if (!deleted) problems.push('flight: a click on the floating c1\'s ✕ did not delete it')
  await waitForFlightBoardAtRest(page)
}

// A card the scene refuses ends its flight on the page: a crumple deletes it,
// and a press still held on its ✕ deletes at the click. An element with a
// hyphen in its name is content the scene does not copy.
export async function refusedCardLeaves(ctx) {
  const { go, problems } = ctx
  await go('flight')
  await waitForFlightBoardAtRest(ctx.page)
  await ctx.page.$eval('.l14-card[data-card="c1"]', (card) => card.append(document.createElement('x-refused')))
  await ctx.page.focus('.l14-card[data-card="c1"] .l14-del')
  await ctx.page.keyboard.press('Enter')
  const gone = await ctx.page.waitForFunction(() => !document.querySelector('.l14-card[data-card="c1"]') && !window.__flight, { timeout: 5_000 }).then(() => true, () => false)
  await waitForFlightBoardAtRest(ctx.page)
  if (!gone) problems.push('flight: c1, which the scene refused, was never deleted from the board')
  const card = await ctx.page.$eval('.l14-card .l14-del', (element) => {
    const host = element.closest('.l14-card')
    host.append(document.createElement('x-refused'))
    const box = element.getBoundingClientRect()
    return { id: host.dataset.card, x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  await ctx.page.mouse.move(card.x, card.y)
  await ctx.page.mouse.down()
  const refused = await ctx.page.waitForFunction((id) => !window.__flight?.flights.has(id), { timeout: 3_000 }, card.id).then(() => true, () => false)
  const stillThere = await ctx.page.$(`.l14-card[data-card="${card.id}"]`)
  await ctx.page.mouse.up()
  const deleted = await ctx.page.waitForFunction((id) => !document.querySelector(`.l14-card[data-card="${id}"]`), { timeout: 3_000 }, card.id).then(() => true, () => false)
  await waitForFlightBoardAtRest(ctx.page)
  if (!refused || !stillThere) problems.push(`flight: the scene did not hand a pressed, refused ${card.id} back to the page while held (refused ${refused}, on the page ${Boolean(stillThere)}), so its click was not checked`)
  else if (!deleted) problems.push(`flight: a still press on the ✕ of ${card.id}, which the scene refused mid-press, did not delete it at the click`)
}
