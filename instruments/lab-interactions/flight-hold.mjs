// Flight's hold cases for gate:lab-interactions: a drop released before the
// scene holds the card, a floating card at rest, the ring on pointer focus, and
// Escape and a touch release inside the site's iframe. Each reads the page's
// own markers (.l14-*, data-col, data-card and window.__flight).

import { flightReady, waitForFlightBoardAtRest, waitForFloatAtRest } from '../flightBoard.mjs'

// The board takes drops only once the scene holds the card, about 50 ms after
// the press (m4max, 2026-12-15: a 45 ms drag returned to Queue 3 of 3 times),
// so a release before then has to keep its drop until the hold arrives.
export async function dropBeforeHold(ctx) {
  const { go, problems } = ctx
  // The release has to beat a hold of about 50 ms through the protocol, so a
  // slow run may miss the window; it gets three tries before it counts.
  for (let attempt = 1; attempt <= 3; attempt++) {
    await go('flight')
    await waitForFlightBoardAtRest(ctx.page)
    const point = (selector, fy) => ctx.page.$eval(selector, (element, fy) => {
      const box = element.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height * fy }
    }, fy)
    const from = await point('.l14-card[data-card="c1"] h3', 0.5)
    const to = await point('[data-col="today"] ul', 0.3)
    await ctx.page.evaluate(() => {
      // Read from the page, not the flight's own bookkeeping, so a flight that
      // forgets the drop still counts as exercised.
      window.addEventListener('pointerup', () => {
        const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
        const sceneHolds = Boolean(slot) && getComputedStyle(slot).visibility === 'hidden'
        window.__releasedBeforeHold = Boolean(window.__flight?.flight.current) && !sceneHolds
      }, { capture: true, once: true })
    })
    await ctx.page.mouse.move(from.x, from.y)
    await ctx.page.mouse.down()
    await ctx.page.mouse.move(to.x, to.y)
    await ctx.page.mouse.up()
    const exercised = await ctx.page.evaluate(() => window.__releasedBeforeHold)
    if (!exercised) {
      await waitForFlightBoardAtRest(ctx.page)
      continue
    }
    const dropped = await ctx.page.waitForFunction(() => Boolean(document.querySelector('[data-col="today"] .l14-card[data-card="c1"]')), { timeout: 5_000 }).then(() => true, () => false)
    if (!dropped) problems.push('flight: a drag released before the lift lost its drop')
    return
  }
  problems.push('flight: in three tries the drag finished after the scene held the card, so the early drop was not exercised')
}

// A floating card that has stopped moving draws the same pixels each frame,
// so the canvas must stop presenting until something moves it. Frames are
// counted as `getCurrentTexture` calls, the canvas's own presents.
export async function restWhileFloating(ctx) {
  const { go, problems } = ctx
  await go('flight')
  await ctx.page.evaluate(() => {
    window.__presents = 0
    const present = GPUCanvasContext.prototype.getCurrentTexture
    GPUCanvasContext.prototype.getCurrentTexture = function (...args) {
      window.__presents++
      return present.apply(this, args)
    }
  })
  await waitForFlightBoardAtRest(ctx.page)
  await ctx.page.click('.l14-card[data-card="c1"] h3')
  await ctx.page.waitForFunction(() => window.__flight?.flight.current?.mode === 'float')
  // Settled: no present for 500 ms, within 6 s of the float.
  const settled = await ctx.page.waitForFunction(() => {
    const now = performance.now()
    if (window.__presents !== window.__lastCount) {
      window.__lastCount = window.__presents
      window.__lastChange = now
    }
    return now - window.__lastChange >= 500 ? { count: window.__presents } : false
  }, { timeout: 6_000, polling: 50 }).then((handle) => handle.jsonValue(), () => undefined).then((result) => result?.count)
  if (settled === undefined) {
    problems.push('flight: a floating card never stopped presenting frames for 500 ms')
    return
  }
  if (settled === 0) {
    problems.push('flight: the present counter saw no frames, so the idle check measured nothing')
    return
  }
  await new Promise((resolve) => setTimeout(resolve, 1_000))
  const idle = await ctx.page.evaluate((from) => ({
    frames: window.__presents - from,
    mode: window.__flight?.flight.current?.mode,
    sceneHolds: (() => {
      const slot = document.querySelector('.l14-slot [data-gpu-page-slot]')
      return Boolean(slot) && getComputedStyle(slot).visibility === 'hidden'
    })(),
  }), settled)
  if (idle.mode !== 'float' || !idle.sceneHolds) {
    problems.push(`flight: the card was no longer floating in the scene after the idle second (${JSON.stringify(idle)}), so the idle check measured a landed card`)
    return
  }
  if (idle.frames > 0) problems.push(`flight: a floating card at rest presented ${idle.frames} frames in 1 s`)
  await ctx.page.keyboard.press('Escape')
  const landed = await ctx.page.waitForFunction(() => !window.__flight, { timeout: 5_000 }).then(() => true, () => false)
  if (!landed) problems.push('flight: Escape did not land a floating card at rest')
}

// A click on a floating card reaches its controls as a forwarded click, and
// the focus that follows it must not wear the browser's keyboard ring.
export async function pointerFocusRing(ctx) {
  const { go, problems } = ctx
  await go('flight')
  await waitForFlightBoardAtRest(ctx.page)
  const summary = '.l14-card[data-card="c1"] .l14-move summary'
  const box = await (await ctx.page.$(summary)).boundingBox()
  await ctx.page.click('.l14-card[data-card="c1"] h3')
  await ctx.page.waitForFunction(() => window.__flight?.flight.current?.mode === 'float')
  if (!await waitForFloatAtRest(ctx.page)) {
    problems.push('flight: a floating card never came to rest, so the ring on pointer focus was not checked')
    return
  }
  await ctx.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await new Promise((resolve) => setTimeout(resolve, 200))
  const ring = await ctx.page.$eval(summary, (element) => ({
    focused: document.activeElement === element,
    pointerFocus: element.hasAttribute('data-pointer-focus'),
    outline: getComputedStyle(element).outlineStyle,
  }))
  if (!ring.focused || !ring.pointerFocus) problems.push(`flight: a click on a floating card's Move did not focus it from the pointer (${JSON.stringify(ring)}), so the ring was not checked`)
  else if (ring.outline !== 'none') problems.push(`flight: a click on a floating card's Move drew the ${ring.outline} keyboard ring`)
  await ctx.page.keyboard.press('Escape')
  await ctx.page.keyboard.press('Escape')
  await waitForFlightBoardAtRest(ctx.page)
}

// The site shows each demo in an iframe, and a cancelled press never gives
// an iframe focus, so this tap is made through the shell page: the
// standalone page has focus from the start and would pass without the fix.
// The site's opening cover takes every press until the framed scene reports
// ready and the cover has faded (apps/lab/src/components/siteOpening.ts).
function waitForSiteReveal(page) {
  return page.waitForFunction(() => !document.getElementById('site-opening'), { timeout: 30_000 })
}

export async function landFloatFromShell(ctx) {
  const { go, problems } = ctx
  await go('flight')
  const shell = new URL(ctx.page.url())
  shell.searchParams.delete('bare')
  await ctx.page.goto(shell.href, { waitUntil: 'load' })
  const frame = await (await ctx.page.waitForSelector('iframe.site-frame')).contentFrame()
  await frame.waitForFunction(flightReady, { timeout: 30_000 })
  await waitForFlightBoardAtRest(frame)
  await waitForSiteReveal(ctx.page)
  const heading = await frame.$('.l14-card[data-card="c1"] h3')
  const box = await heading.boundingBox()
  await ctx.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await frame.waitForFunction(() => window.__flight?.flight.current?.mode === 'float')
  if (!await frame.evaluate(() => document.hasFocus())) problems.push('flight: a press on a card left the site iframe without focus')
  await ctx.page.keyboard.press('Escape')
  const landed = await frame.waitForFunction(() => !window.__flight, { timeout: 5_000 }).then(() => true, () => false)
  if (!landed) problems.push('flight: Escape did not land a floating card inside the site iframe')
}

// A touch that ends above the site's iframe is hit-tested into the shell page
// unless the scene holds its capture, and then the frame never hears the
// release (m4max, 2026-12-15: 4 of 4 such releases lost before the board
// took the capture). The wad has to leave the hand and the flight has to end.
export async function releaseTouchAboveFrame(ctx) {
  const { go, problems } = ctx
  await go('flight', { hasTouch: true })
  const shell = new URL(ctx.page.url())
  shell.searchParams.delete('bare')
  await ctx.page.goto(shell.href, { waitUntil: 'load' })
  const frameElement = await ctx.page.waitForSelector('iframe.site-frame')
  const frame = await frameElement.contentFrame()
  await frame.waitForFunction(flightReady, { timeout: 30_000 })
  await waitForFlightBoardAtRest(frame)
  await waitForSiteReveal(ctx.page)
  const frameBox = await frameElement.boundingBox()
  const button = await (await frame.$('.l14-card[data-card="c1"] .l14-del')).boundingBox()
  const start = { x: button.x + button.width / 2, y: button.y + button.height / 2 }
  const endY = frameBox.y - 20
  await ctx.page.touchscreen.touchStart(start.x, start.y)
  await frame.waitForFunction(() => window.__flight?.flight.current?.mode === 'crumple', { timeout: 5_000 })
  const formed = await frame.waitForFunction(() => (window.__flight?.flight.current?.crumpleT ?? 0) >= 0.62, { timeout: 3_000 }).then(() => true, () => false)
  if (!formed) {
    problems.push('flight: a touch held on the ✕ never balled c1 up, so a throw released above the frame was not exercised')
    await ctx.page.touchscreen.touchEnd()
    return
  }
  for (let step = 1; step <= 6; step++) {
    await ctx.page.touchscreen.touchMove(start.x + step * 5, start.y + ((endY - start.y) * step) / 6)
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
  const inHand = await frame.evaluate(() => window.__flight?.flight.current?.crumpleHeld === true)
  if (!inHand) {
    problems.push('flight: the wad left the hand before the touch ended above the frame, so the release was not exercised')
    await ctx.page.touchscreen.touchEnd()
    return
  }
  await ctx.page.touchscreen.touchEnd()
  const released = await frame.waitForFunction(() => window.__flight?.flight.current?.crumpleHeld !== true, { timeout: 2_000 }).then(() => true, () => false)
  if (!released) {
    problems.push('flight: a touch released above the site iframe left the wad in the hand')
    return
  }
  const deleted = await frame.waitForFunction(() => document.querySelectorAll('.l14-slot').length === 7, { timeout: 10_000 }).then(() => true, () => false)
  if (!deleted) problems.push('flight: a wad thrown by a touch released above the site iframe was never deleted')
}
