// Flight's touch cases for gate:lab-interactions: a second finger on a held
// card or beside an open Move, a tap below an open Move, and a touch re-grab of
// a floating card. Each reads the page's own markers (.l14-*, data-col,
// data-card and window.__flight).

import { waitForFlightBoardAtRest, waitForFloatAtRest } from '../flightBoard.mjs'

// A second finger pressed on a card that the first finger holds must not take
// it: the hand is the pointer that pressed.
export async function secondFingerOnHeldCard(ctx) {
  const { go, problems } = ctx
  await go('flight', { hasTouch: true })
  await waitForFlightBoardAtRest(ctx.page)
  const cdp = await ctx.page.createCDPSession()
  const title = await ctx.page.$eval('.l14-card[data-card="c1"] h3', (element) => {
    const box = element.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  const first = { id: 0, x: title.x, y: title.y }
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  await touch('touchStart', [first])
  for (let step = 1; step <= 4; step++) {
    first.y += 6
    await touch('touchMove', [first])
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
  const held = await ctx.page.waitForFunction(() => {
    const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
    return window.__flight?.flight.current?.mode === 'held' && Boolean(slot) && getComputedStyle(slot).visibility === 'hidden'
  }, { timeout: 10_000 }).then(() => true, () => false)
  if (!held) {
    problems.push('flight: a touch drag did not put the card in the scene, so the second finger was not exercised')
    await touch('touchEnd', [])
    return
  }
  const hand = await ctx.page.evaluate(() => {
    window.__otherPresses = 0
    const hand = window.__flight.flight.current.pointerId
    window.__otherEnds = []
    window.addEventListener('pointerdown', (event) => { if (event.isTrusted && event.pointerId !== hand) window.__otherPresses += 1 }, true)
    for (const type of ['pointerup', 'pointercancel']) {
      window.addEventListener(type, (event) => { if (event.isTrusted && event.pointerId !== hand) window.__otherEnds.push(type) }, true)
    }
    return hand
  })
  const second = { id: 1, x: first.x + 60, y: first.y }
  await touch('touchStart', [first, second])
  await new Promise((resolve) => setTimeout(resolve, 100))
  for (let step = 1; step <= 6; step++) {
    second.x += 30
    await touch('touchMove', [first, second])
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
  const after = await ctx.page.evaluate(() => {
    const f = window.__flight?.flight.current
    return f ? { pointerId: f.pointerId, px: f.px, presses: window.__otherPresses } : null
  })
  await touch('touchEnd', [second])
  await new Promise((resolve) => setTimeout(resolve, 100))
  first.y += 40
  await touch('touchMove', [first])
  await ctx.page.waitForFunction((y) => Math.abs((window.__flight?.flight.current?.py ?? Infinity) - y) <= 2, { timeout: 2_000 }, first.y).catch(() => {})
  const afterLift = await ctx.page.evaluate(() => {
    const f = window.__flight?.flight.current
    return { mode: f?.mode, pointerId: f?.pointerId, py: f?.py, ends: window.__otherEnds }
  })
  await touch('touchEnd', [])
  const landing = await ctx.page.waitForFunction(() => window.__flight?.flight.current?.mode !== 'held', { timeout: 2_000 }).then(() => true, () => false)
  await waitForFlightBoardAtRest(ctx.page)
  if (!landing) problems.push('flight: the first finger\'s release did not let go of the card after a second finger came and went')
  if (afterLift.py !== undefined && Math.abs(afterLift.py - first.y) > 2) problems.push(`flight: after the second finger lifted, the first finger no longer moved the card (card at y ${afterLift.py}, finger at ${first.y})`)
  if (!after || after.presses < 1) {
    problems.push(`flight: the second finger's press never reached the page, so the second finger was not exercised (${JSON.stringify(after)})`)
    return
  }
  if (after.pointerId !== hand || Math.abs(after.px - first.x) > 2) {
    problems.push(`flight: a second finger took the held card (hand ${hand}, after ${JSON.stringify(after)}, first finger at x ${first.x})`)
  }
  if (!afterLift.ends.includes('pointerup')) {
    problems.push(`flight: the second finger was never released on its own (${JSON.stringify(afterLift.ends)}), so its release was not exercised`)
  } else if (afterLift.mode !== 'held' || afterLift.pointerId !== hand) {
    problems.push(`flight: lifting the second finger let go of the card the first finger held (${JSON.stringify(afterLift)})`)
  }
}

// A card the mouse holds belongs to that hand: a keyboard delete of it is
// refused, and the board shows the grabbing cursor for the whole drag.
// An open Move closes when the press that found it open ends. A second
// finger that comes and goes meanwhile must not close it under the first,
// which still holds a card the panel's height would move.
export async function moveUnderSecondFinger(ctx) {
  const { go, problems } = ctx
  await go('flight', { hasTouch: true })
  await waitForFlightBoardAtRest(ctx.page)
  await ctx.page.$eval('.l14-card[data-card="c1"] .l14-move summary', (element) => element.click())
  const opened = await ctx.page.waitForSelector('.l14-card[data-card="c1"] .l14-move[open]', { timeout: 2_000 }).then(() => true, () => false)
  if (!opened) {
    problems.push('flight: Move on c1 did not open, so a second finger under an open Move was not checked')
    return
  }
  const cdp = await ctx.page.createCDPSession()
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  const centre = (selector) => ctx.page.$eval(selector, (element) => {
    const box = element.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  const title = await centre('.l14-card[data-card="c2"] h3')
  const heading = await centre('.l14-col h2')
  const first = { id: 0, ...title }
  const second = { id: 1, ...heading }
  await ctx.page.evaluate(() => {
    window.__secondUps = 0
    window.addEventListener('pointerup', (event) => { if (event.isTrusted && !event.isPrimary) window.__secondUps += 1 }, true)
  })
  await touch('touchStart', [first])
  await new Promise((resolve) => setTimeout(resolve, 50))
  await touch('touchStart', [first, second])
  await new Promise((resolve) => setTimeout(resolve, 50))
  await touch('touchEnd', [second])
  // A touch release waits up to 300 ms for its click before Move closes
  // (TAP_CLICK_WAIT_MS in FlightCardBody.tsx), so look after that.
  await new Promise((resolve) => setTimeout(resolve, 500))
  const whileFirstHeld = await ctx.page.evaluate(() => ({
    open: document.querySelector('.l14-card[data-card="c1"] .l14-move').open,
    secondUps: window.__secondUps,
  }))
  await touch('touchEnd', [])
  const closed = await ctx.page.waitForFunction(() => !document.querySelector('.l14-card[data-card="c1"] .l14-move').open, { timeout: 1_000 }).then(() => true, () => false)
  await waitForFlightBoardAtRest(ctx.page)
  if (whileFirstHeld.secondUps < 1) problems.push('flight: the second finger\'s release was never seen, so Move under a second finger was not checked')
  else if (!whileFirstHeld.open) problems.push('flight: a second finger\'s release closed Move while the first finger still pressed')
  if (!closed) problems.push('flight: Move stayed open after the press that found it open ended')
}

// A tap on a control below an open Move reaches that control. The browser
// aims a tap's click after the finger lifts, so the panel must not close
// and move the control up before then.
export async function tapBelowOpenMove(ctx) {
  const { go, problems } = ctx
  await go('flight', { hasTouch: true })
  await waitForFlightBoardAtRest(ctx.page)
  await ctx.page.$eval('.l14-card[data-card="c1"] .l14-move summary', (element) => element.click())
  if (!await ctx.page.waitForSelector('.l14-card[data-card="c1"] .l14-move[open]', { timeout: 2_000 }).then(() => true, () => false)) {
    problems.push('flight: Move on c1 did not open, so a tap below it was not checked')
    return
  }
  const box = await ctx.page.$eval('.l14-card[data-card="c2"] .l14-check input', (element) => {
    const rect = element.closest('label').getBoundingClientRect()
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, checked: element.checked }
  })
  await ctx.page.touchscreen.tap(box.x, box.y)
  await new Promise((resolve) => setTimeout(resolve, 400))
  const after = await ctx.page.evaluate(() => ({
    checked: document.querySelector('.l14-card[data-card="c2"] .l14-check input').checked,
    open: document.querySelector('.l14-card[data-card="c1"] .l14-move').open,
  }))
  if (after.checked === box.checked) problems.push(`flight: a tap on c2's Done below an open Move missed it (open after: ${after.open})`)
  if (after.open) problems.push('flight: a tap below an open Move left it open')
}

// A finger that grabs a floating card again and drags it vertically keeps
// it. After a touch the canvas lets presses through, so the page under the
// card receives the touch, and if it allowed a pan the browser would take the
// gesture and cancel the pointer, sending the card home.
export async function touchRegrabFloating(ctx) {
  const { go, problems } = ctx
  await go('flight', { hasTouch: true })
  await waitForFlightBoardAtRest(ctx.page)
  const cdp = await ctx.page.createCDPSession()
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  const title = await ctx.page.$eval('.l14-card[data-card="c1"] h3', (element) => {
    const box = element.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  await touch('touchStart', [{ id: 0, ...title }])
  await touch('touchEnd', [])
  if (!await waitForFloatAtRest(ctx.page)) {
    problems.push('flight: a tap did not float the card, so a touch re-grab was not checked')
    return
  }
  await ctx.page.evaluate(() => {
    window.__cancels = 0
    window.addEventListener('pointercancel', (event) => { if (event.isTrusted) window.__cancels += 1 }, true)
  })
  const finger = { id: 0, ...title }
  await touch('touchStart', [finger])
  const modes = []
  for (let step = 1; step <= 10; step++) {
    finger.y += 10
    await touch('touchMove', [finger])
    await new Promise((resolve) => setTimeout(resolve, 16))
    modes.push(await ctx.page.evaluate(() => window.__flight?.flight.current?.mode))
  }
  const cancels = await ctx.page.evaluate(() => window.__cancels)
  await touch('touchEnd', [])
  await waitForFlightBoardAtRest(ctx.page)
  if (!modes.includes('held')) problems.push(`flight: a touch on a floating card did not take it in the hand (modes ${modes.join(',')})`)
  else if (cancels > 0 || modes.at(-1) !== 'held') problems.push(`flight: a vertical touch drag of a floating card was taken by the browser (${cancels} pointercancel, modes ${modes.join(',')})`)
}
