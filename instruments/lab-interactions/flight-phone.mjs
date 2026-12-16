// Flight's phone cases for gate:lab-interactions: the board fits a phone, a
// finger scrolls the page from a card's body and drags only by the title, and
// the ✕ shows with a finger-sized hit area.

import { waitForFlightBoardAtRest, waitForFloatAtRest } from '../flightBoard.mjs'

// An iPhone 14's viewport, the width where Today ran off the right edge. The
// page loads at that size, so its first layout is the phone's.
const PHONE = { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true }
// WCAG 2.5.8's minimum target, and the 44 px the ✕ claims on touch screens.
const MIN_TARGET_PX = 24
const TOUCH_TARGET_PX = 44
const SWIPE_STEPS = 10
const SWIPE_STEP_PX = 24

async function openOnPhone(ctx) {
  await ctx.go('flight', { hasTouch: true, viewport: PHONE })
  const width = await ctx.page.evaluate(() => window.innerWidth)
  if (width !== PHONE.width) ctx.problems.push(`flight: the phone page loaded ${width} px wide, not ${PHONE.width}`)
  await waitForFlightBoardAtRest(ctx.page)
}

export async function phoneBoardFits(ctx) {
  await openOnPhone(ctx)
  const fit = await ctx.page.evaluate(() => {
    const scene = document.querySelector('.l14')
    const boxes = [...document.querySelectorAll('.l14-slot, .l14-col')].map((element) => element.getBoundingClientRect())
    return {
      overflow: scene.scrollWidth - scene.clientWidth,
      right: Math.round(Math.max(...boxes.map((box) => box.right))),
      width: scene.clientWidth,
      slots: document.querySelectorAll('.l14-slot').length,
      columns: document.querySelectorAll('.l14-col').length,
    }
  })
  if (fit.slots !== 8 || fit.columns !== 2) ctx.problems.push(`flight: at 390 px the board shows ${fit.slots} cards in ${fit.columns} columns, not 8 in 2`)
  if (fit.overflow > 0 || fit.right > fit.width) ctx.problems.push(`flight: at 390 px the board runs ${Math.max(fit.overflow, fit.right - fit.width)} px past the right edge`)
}

// A swipe on c2's body scrolls the board and lifts nothing, and leaves c2's
// open Move panel open. Touch events sent through CDP pass Chrome's
// touch-action check, as knobs-pointer.mjs's swipe on a dial label shows.
// 10 moves of 24 px make a 240 px swipe.
export async function touchScrollsFromBody(ctx) {
  await openOnPhone(ctx)
  await ctx.page.$eval('.l14-card[data-card="c2"] .l14-move summary', (element) => element.click())
  const at = await ctx.page.evaluate(() => {
    const body = document.querySelector('.l14-card[data-card="c2"] p').getBoundingClientRect()
    window.__liftedDuringSwipe = false
    const watch = () => {
      if (window.__flight || document.querySelector('.l14-carrying')) window.__liftedDuringSwipe = true
      if (!window.__swipeDone) requestAnimationFrame(watch)
    }
    window.__swipeDone = false
    requestAnimationFrame(watch)
    return { x: body.x + body.width / 2, y: body.y + body.height / 2, scrollTop: document.querySelector('.l14').scrollTop }
  })
  const cdp = await ctx.page.createCDPSession()
  const finger = { id: 0, x: at.x, y: at.y }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] })
  for (let step = 0; step < SWIPE_STEPS; step++) {
    finger.y -= SWIPE_STEP_PX
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [finger] })
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await new Promise((resolve) => setTimeout(resolve, 300))
  const after = await ctx.page.evaluate(() => {
    window.__swipeDone = true
    return {
      scrollTop: document.querySelector('.l14').scrollTop,
      lifted: window.__liftedDuringSwipe || Boolean(window.__flight),
      moveOpen: document.querySelector('.l14-card[data-card="c2"] .l14-move').open,
    }
  })
  await cdp.detach()
  const scrolled = after.scrollTop - at.scrollTop
  if (after.lifted) ctx.problems.push(`flight: a swipe on c2's body lifted the card (scrolled ${Math.round(scrolled)} px)`)
  if (scrolled < 100) ctx.problems.push(`flight: a swipe on c2's body scrolled the board ${Math.round(scrolled)} px, not about 240`)
  if (!after.moveOpen) ctx.problems.push('flight: a swipe on c2\'s body closed its open Move panel')
}

export async function touchDeleteTarget(ctx) {
  await openOnPhone(ctx)
  const target = await ctx.page.evaluate(() => {
    const card = document.querySelector('.l14-card[data-card="c1"]')
    const del = card.querySelector('.l14-del')
    const title = card.querySelector('h3').getBoundingClientRect()
    const box = del.getBoundingClientRect()
    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2
    const reach = (dx, dy) => {
      let px = 0
      while (px < 40 && document.elementFromPoint(cx + dx * (px + 1), cy + dy * (px + 1)) === del) px++
      return px
    }
    const titleEdge = document.elementFromPoint(cx, title.top + 0.5)
    return {
      opacity: getComputedStyle(del).opacity,
      width: reach(-1, 0) + reach(1, 0) + 1,
      height: reach(0, -1) + reach(0, 1) + 1,
      titleEdgeTaken: titleEdge === del,
    }
  })
  const smaller = Math.min(target.width, target.height)
  if (target.opacity !== '1') ctx.problems.push(`flight: on a touch screen the ✕ is hidden (opacity ${target.opacity})`)
  if (smaller < TOUCH_TARGET_PX) ctx.problems.push(`flight: on a touch screen the ✕ takes presses across ${target.width} by ${target.height} px, under ${smaller < MIN_TARGET_PX ? `WCAG 2.5.8's ${MIN_TARGET_PX}` : TOUCH_TARGET_PX} px`)
  if (target.titleEdgeTaken) ctx.problems.push('flight: on a touch screen the ✕ takes presses on the top edge of its card\'s title, where a drag starts')
}

// A drag within Today stays in Today on a phone, where Today sits below
// Queue: c5, dragged by its title past the middle of c6, lands after c6.
// The hand moves 20 px a frame and holds still before letting go, so the
// release carries no throw.
export async function phoneDragStaysInToday(ctx) {
  await openOnPhone(ctx)
  const layout = await ctx.page.evaluate(() => {
    const scene = document.querySelector('.l14')
    const card = (id) => document.querySelector(`.l14-card[data-card="${id}"]`)
    scene.scrollTop += card('c5').getBoundingClientRect().top - 120
    const title = card('c5').querySelector('h3').getBoundingClientRect()
    const next = card('c6').getBoundingClientRect()
    return { from: { x: title.x + title.width / 2, y: title.y + title.height / 2 }, toY: next.top + next.height / 2 + 40 }
  })
  const cdp = await ctx.page.createCDPSession()
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ id: 0, x: layout.from.x, y }] })
  await touch('touchStart', layout.from.y)
  let y = layout.from.y
  while (y < layout.toY) {
    y = Math.min(layout.toY, y + 20)
    await touch('touchMove', y)
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
  await new Promise((resolve) => setTimeout(resolve, 300))
  await touch('touchMove', y)
  await touch('touchEnd', y)
  await cdp.detach()
  await ctx.page.waitForFunction(() => !window.__flight, { timeout: 5_000 }).catch(() => {})
  await waitForFlightBoardAtRest(ctx.page)
  const columns = await ctx.page.evaluate(() => Object.fromEntries(['queue', 'today'].map((col) => [col, [...document.querySelectorAll(`[data-col="${col}"] .l14-card`)].map((card) => card.dataset.card).join(',')])))
  if (columns.today !== 'c6,c5,c7,c8') ctx.problems.push(`flight: on a phone, c5 dragged below c6 left Today ${columns.today} and Queue ${columns.queue}`)
}

// While a card floats, its drawn face hangs past its empty slot, over other
// cards, so a finger that grabs it there lands on a card that would pan. The
// board refuses every pan until the cards are back, so the browser cannot
// take that drag; a swipe on c2's body while c1 floats only lands c1, as any
// press outside a floating card does.
export async function swipeWhileFloatingLandsOnly(ctx) {
  await openOnPhone(ctx)
  const cdp = await ctx.page.createCDPSession()
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  const title = await ctx.page.$eval('.l14-card[data-card="c1"] h3', (element) => {
    const box = element.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  await touch('touchStart', [{ id: 0, ...title }])
  await touch('touchEnd', [])
  if (!await waitForFloatAtRest(ctx.page)) {
    ctx.problems.push('flight: on a phone a tap on c1\'s title did not float it, so a swipe under a floating card was not checked')
    return
  }
  const at = await ctx.page.evaluate(() => {
    const body = document.querySelector('.l14-card[data-card="c2"] p').getBoundingClientRect()
    return { x: body.x + body.width / 2, y: body.y + body.height / 2, scrollTop: document.querySelector('.l14').scrollTop }
  })
  const finger = { id: 0, x: at.x, y: at.y }
  await touch('touchStart', [finger])
  for (let step = 0; step < SWIPE_STEPS; step++) {
    finger.y -= SWIPE_STEP_PX
    await touch('touchMove', [finger])
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
  await touch('touchEnd', [])
  await cdp.detach()
  const landed = await ctx.page.waitForFunction(() => !window.__flight, { timeout: 5_000 }).then(() => true, () => false)
  const scrolled = await ctx.page.evaluate((before) => Math.round(document.querySelector('.l14').scrollTop - before), at.scrollTop)
  if (Math.abs(scrolled) > 4) ctx.problems.push(`flight: a swipe on c2 while c1 floated scrolled the board ${scrolled} px`)
  if (!landed) ctx.problems.push('flight: a swipe on c2 while c1 floated did not land c1')
}

// A card dragged to the bottom edge scrolls the board under it, and the card
// takes the slot now under the still finger, so a drag can carry it below the
// screen. Its place counts across Queue then Today, where the stacked columns
// put the finger.
export async function phoneEdgeScroll(ctx) {
  await openOnPhone(ctx)
  await waitForFlightBoardAtRest(ctx.page)
  const from = await ctx.page.$eval('.l14-card[data-card="c1"] h3', (element) => {
    const box = element.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })
  const edge = 844 - 12
  const cdp = await ctx.page.createCDPSession()
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ id: 0, x: from.x, y }] })
  await touch('touchStart', from.y)
  for (let y = from.y; y < edge;) {
    y = Math.min(edge, y + 24)
    await touch('touchMove', y)
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
  const place = () => ({
    scrolled: document.querySelector('.l14').scrollTop,
    rank: [...document.querySelectorAll('[data-col="queue"] .l14-card, [data-col="today"] .l14-card')].findIndex((card) => card.dataset.card === 'c1'),
  })
  const sceneHolds = await ctx.page.waitForFunction(() => (window.__flight?.flights.get('c1')?.plate.p.z ?? 0) > 1, { timeout: 3_000 }).then(() => true, () => false)
  const atEdge = await ctx.page.evaluate(place)
  await new Promise((resolve) => setTimeout(resolve, 1_200))
  const held = await ctx.page.evaluate(place)
  await touch('touchEnd', edge)
  await cdp.detach()
  await ctx.page.waitForFunction(() => !window.__flight, { timeout: 5_000 }).catch(() => {})
  await waitForFlightBoardAtRest(ctx.page)
  const scrolled = held.scrolled - atEdge.scrolled
  if (!sceneHolds) ctx.problems.push('flight: on a phone, the scene never took c1 from the finger, so the edge scroll of a scene hold was not checked')
  else if (atEdge.rank < 0 || atEdge.rank === 7) ctx.problems.push(`flight: on a phone, c1 was at place ${atEdge.rank + 1} when the finger reached the bottom edge, so the edge scroll was not checked`)
  else if (scrolled < 200) ctx.problems.push(`flight: on a phone, c1 held at the bottom edge for 1.2 s scrolled the board ${scrolled} px`)
  else if (held.rank === atEdge.rank) ctx.problems.push(`flight: on a phone, the board scrolled ${scrolled} px under c1 at the bottom edge, but c1 kept its place ${atEdge.rank + 1}`)
  else if (held.rank < atEdge.rank) ctx.problems.push(`flight: on a phone, the board scrolled ${scrolled} px under c1 at the bottom edge, and c1 went from place ${atEdge.rank + 1} to ${held.rank + 1}`)
}
