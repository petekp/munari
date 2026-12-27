// Knobs pointer cases for gate:lab-interactions: a click on the slab toggles
// power, a touch drag on a dial runs to its release, the page still scrolls
// under content and canvas that allow it, and a mouse drag that leaves the
// slab keeps turning the dial. Each
// reads the parked panel's own markers (data-munari-anchor, aria-valuenow).
// `ctx.sourcePoint` projects a parked element's centre onto the slab.

const SOURCE = 'knobs-panel'
const SLAB = 'knobs-panel-surface'
const DIAL = '[data-munari-anchor^="knob:"]'
const LABEL = '.knb-dial-label'
const parked = (selector) => `[data-munari-source-host][data-munari-surface="${SOURCE}"] ${selector}`
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// These cases check the relay. A press the browser delivered itself took the
// native route (decisions.md #39), which they do not exercise.
const notRelayed = (heard, what) => heard.press === 'relayed' ? null : `knobs: ${what} reached the dial as ${heard.press ?? 'no press'}, so the relay was not exercised`

// Room to scroll in both axes, in the page Knobs scrolls. The canvas sticks to
// that page's window, so every swipe in these cases starts on the canvas.
async function addScrollRoom(page) {
  await page.addStyleTag({ content: '.knb-scroll-extent { width: 4000px !important; height: 4000px !important; }' })
}

const scrolledTo = (page) => page.$eval('.knb-page', (scroller) => [scroller.scrollLeft, scroller.scrollTop])

// The scroll cases ask only whether a swipe scrolled the page, so they read
// the position on the first frame it moves rather than after the fling.
async function scrollAfterSwipe(page) {
  return page.$eval('.knb-page', async (scroller) => {
    for (let frame = 0; frame < 10 && scroller.scrollLeft === 0 && scroller.scrollTop === 0; frame++) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    return [scroller.scrollLeft, scroller.scrollTop]
  })
}

// An instant scroll ends any fling still running, so no frames need to pass.
async function resetScroll(page) {
  await page.$eval('.knb-page', (scroller) => scroller.scrollTo({ left: 0, top: 0, behavior: 'instant' }))
}

// Each dispatched touch event took about 1.6 s on CI's software WebGPU
// (run 49857270815, 2026-12-16: touchDialDragHolds sent 14 in 23.3 s), so a
// swipe sends as few moves as still show a drag that holds and a page that scrolls.
const TOUCH_MOVES = 4

async function swipe(cdp, from, dx, dy) {
  const finger = { id: 0, x: from.x, y: from.y }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] })
  for (let step = 0; step < TOUCH_MOVES; step++) {
    finger.x += dx / TOUCH_MOVES
    finger.y += dy / TOUCH_MOVES
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [finger] })
    await pause(16)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

// Records what the parked panel hears from the pointer that pressed the dial.
// The relay dispatches on the parked element under the hand, and Knobs turns a
// dial from the moves that bubble to the panel root, wherever they land.
async function recordDial(page) {
  return page.evaluate(({ host, selector }) => {
    const root = document.querySelector(host)
    const dial = root?.querySelector(selector)
    if (!root || !dial) return null
    const heard = { press: null, moves: 0, cancels: 0, ups: 0, upsOnDial: 0, dialMoveYs: [] }
    window.__dialHeard = heard
    let pointerId = null
    dial.addEventListener('pointerdown', (event) => { pointerId = event.pointerId; heard.press = event.isTrusted ? 'native' : 'relayed' })
    const mine = (event) => event.pointerId === pointerId
    root.addEventListener('pointermove', (event) => {
      if (!mine(event) || !event.buttons) return
      heard.moves += 1
      if (dial.contains(event.target)) heard.dialMoveYs.push(event.clientY)
    })
    root.addEventListener('pointercancel', (event) => { if (mine(event)) heard.cancels += 1 })
    root.addEventListener('pointerup', (event) => {
      if (!mine(event)) return
      heard.ups += 1
      if (dial.contains(event.target)) heard.upsOnDial += 1
    })
    return Number(dial.getAttribute('aria-valuenow'))
  }, { host: `[data-munari-source-host][data-munari-surface="${SOURCE}"]`, selector: DIAL })
}

const dialHeard = (page) => page.evaluate((selector) => ({
  ...window.__dialHeard,
  value: Number(document.querySelector(selector)?.getAttribute('aria-valuenow')),
}), parked(DIAL))

// The slab's projected screen box, to find canvas the slab does not cover.
async function slabBox(page) {
  return page.evaluate((name) => {
    const object = window.__r3f?.scene?.getObjectByName(name)
    if (!object?.geometry) return null
    object.geometry.computeBoundingBox()
    const box = object.geometry.boundingBox
    const canvas = window.__r3f.gl.domElement.getBoundingClientRect()
    const xs = []
    const ys = []
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) {
      const point = object.localToWorld(object.position.clone().set(x, y, 0)).project(window.__r3f.camera)
      xs.push(canvas.left + ((point.x + 1) / 2) * canvas.width)
      ys.push(canvas.top + ((1 - point.y) / 2) * canvas.height)
    }
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }
  }, SLAB)
}

// A finger on a dial turns it until it lifts: the dial's touch-action: none
// holds for the slab, and the page does not scroll under it.
export async function touchDialDragHolds(ctx) {
  const { problems } = ctx
  await addScrollRoom(ctx.page)
  const dial = await ctx.sourcePoint(SOURCE, SLAB, DIAL)
  if (!dial) {
    problems.push('knobs: no dial hit point, so the touch drag was not exercised')
    return
  }
  const before = await recordDial(ctx.page)
  const cdp = await ctx.page.createCDPSession()
  await swipe(cdp, dial, 0, -96)
  await pause(100)
  const heard = await dialHeard(ctx.page)
  const scrolled = await scrolledTo(ctx.page)
  await cdp.detach()
  const unexercised = notRelayed(heard, 'a touch press')
  if (unexercised) problems.push(unexercised)
  if (heard.cancels > 0) problems.push(`knobs: a touch drag on a dial was cancelled (${JSON.stringify(heard)})`)
  if (heard.moves < TOUCH_MOVES - 1 || heard.ups !== 1) problems.push(`knobs: a touch drag on a dial reached it as ${heard.moves} of ${TOUCH_MOVES} moves and ${heard.ups} releases`)
  if (heard.value === before) problems.push(`knobs: a touch drag on a dial left it at ${before}`)
  if (scrolled.some((value) => value !== 0)) problems.push(`knobs: a touch drag on a dial scrolled the page to ${scrolled}`)
}

// The same page keeps the browser's scrolling where nothing forbids it: on
// canvas the slab does not cover, and on panel content whose touch-action is
// auto.
export async function touchScrollsPastSurface(ctx) {
  const { problems } = ctx
  await addScrollRoom(ctx.page)
  const slab = await slabBox(ctx.page)
  const label = await ctx.sourcePoint(SOURCE, SLAB, LABEL)
  if (!slab || !label) {
    problems.push('knobs: no slab box or dial label point, so scrolling past the Surface was not exercised')
    return
  }
  const viewport = await ctx.page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const empty = { x: Math.max(8, slab.left / 2), y: viewport.height / 2 }
  if (slab.left < 16) {
    problems.push(`knobs: the slab covers the canvas from x ${Math.round(slab.left)}, so no empty canvas was swiped`)
    return
  }
  const cdp = await ctx.page.createCDPSession()
  const scrollsBy = async (from, dx, dy) => {
    await resetScroll(ctx.page)
    await swipe(cdp, from, dx, dy)
    return scrollAfterSwipe(ctx.page)
  }
  const emptyUp = await scrollsBy(empty, 0, -200)
  const labelUp = await scrollsBy(label, 0, -200)
  const labelLeft = await scrollsBy(label, -200, 0)
  await resetScroll(ctx.page)
  await cdp.detach()
  if (emptyUp[1] <= 0) problems.push(`knobs: an upward swipe on empty canvas left the page at ${emptyUp}`)
  if (labelUp[1] <= 0) problems.push(`knobs: an upward swipe on a dial label left the page at ${labelUp}`)
  if (labelLeft[0] <= 0) problems.push(`knobs: a leftward swipe on a dial label left the page at ${labelLeft}`)
}

// Knobs is a full-scene canvas, so a click on its power toggle proves
// SurfaceCanvas keeps normal R3F input outside `surfaces` pointer mode.
export async function knobsPowerToggles(ctx) {
  const { problems } = ctx
  const knob = await ctx.sourcePoint(SOURCE, SLAB, '[data-munari-anchor="toggle:power"]')
  if (!knob) {
    problems.push('knobs did not expose the power toggle hit point')
    return
  }
  const selector = parked('[data-munari-anchor="toggle:power"]')
  const before = await ctx.page.$eval(selector, (el) => el.getAttribute('aria-pressed'))
  await ctx.page.mouse.click(knob.x, knob.y)
  const after = await ctx.page.$eval(selector, (el) => el.getAttribute('aria-pressed'))
  if (before === after) problems.push('knobs Surface click did not toggle power')
}

// A mouse drag that starts on a dial and leaves the slab keeps turning it,
// as pointer capture keeps an element hearing its pointer on the page.
export async function dialDragLeavesSlab(ctx) {
  const { problems } = ctx
  const dial = await ctx.sourcePoint(SOURCE, SLAB, DIAL)
  const slab = await slabBox(ctx.page)
  if (!dial || !slab) {
    problems.push('knobs: no dial hit point or slab box, so a drag off the slab was not exercised')
    return
  }
  const viewport = await ctx.page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const below = viewport.height - slab.bottom
  const above = slab.top
  const direction = below >= above ? 1 : -1
  const room = Math.max(below, above)
  if (room < 40) {
    problems.push(`knobs: the slab leaves ${Math.round(room)} px of canvas above or below it, so a drag off the slab was not exercised`)
    return
  }
  const edge = direction > 0 ? slab.bottom : slab.top
  const atEdge = { x: dial.x, y: edge - direction * 4 }
  const outside = { x: dial.x, y: edge + direction * Math.min(room - 8, 80) }
  await recordDial(ctx.page)
  await ctx.page.mouse.move(dial.x, dial.y)
  await ctx.page.mouse.down()
  await ctx.page.mouse.move(atEdge.x, atEdge.y, { steps: 8 })
  const onSlab = await dialHeard(ctx.page)
  await ctx.page.mouse.move(outside.x, outside.y, { steps: 8 })
  const offSlab = await dialHeard(ctx.page)
  await ctx.page.mouse.up()
  await pause(50)
  const released = await dialHeard(ctx.page)
  const unexercised = notRelayed(released, 'a mouse press')
  if (unexercised) problems.push(unexercised)
  if (onSlab.moves < 6) problems.push(`knobs: a dial drag reached the dial as ${onSlab.moves} of 8 moves before it left the slab`)
  const outsideYs = offSlab.dialMoveYs.slice(onSlab.dialMoveYs.length)
  const advancing = outsideYs.every((y, i) => i === 0 || direction * (y - outsideYs[i - 1]) > 0)
  if (outsideYs.length < 6) problems.push(`knobs: a dial drag that left the slab reached the dial as ${outsideYs.length} of 8 moves off the slab`)
  else if (!advancing) problems.push(`knobs: the moves a dial heard off the slab did not keep travelling past its edge (y ${outsideYs.map(Math.round).join(', ')})`)
  if (released.ups !== 1 || released.upsOnDial !== 1 || released.cancels !== 0) problems.push(`knobs: a dial drag released off the slab ended with ${released.ups} pointerups, ${released.upsOnDial} of them on the dial, and ${released.cancels} pointercancels`)
}

// Knobs at rest submits no GPU work: its canvas draws only while
// knobsRestClock is active (decisions.md #88), and the clock stops 5000 ms
// after the last input plus its 1000 ms fade, the restClock defaults Knobs
// keeps. The wake move must show the canvas drawing, so a counter that misses
// the canvas's submits fails the case instead of passing it.
const KNOBS_RESTS_AFTER_MS = 6000
// Three of CI's slowest awake frames, about 600 ms each (run 49969797953,
// 2026-12-17), so a quiet window cannot fall between two awake frames.
const QUIET_MS = 2000
const REST_DEADLINE_MS = KNOBS_RESTS_AFTER_MS + 8000

export async function knobsRestsIdle(ctx) {
  const { problems, page } = ctx
  const counting = await page.evaluate(() => {
    if (!('GPUQueue' in window)) return false
    if (window.__knobsSubmits) return true
    const counter = (window.__knobsSubmits = { count: 0 })
    const submit = GPUQueue.prototype.submit
    GPUQueue.prototype.submit = function (buffers) {
      counter.count++
      return submit.call(this, buffers)
    }
    return true
  })
  if (!counting) {
    problems.push('knobs: the page has no WebGPU queue to count, so rest was not exercised')
    return
  }
  const submits = () => page.evaluate(() => window.__knobsSubmits.count)
  const awakeFrom = await submits()
  await page.mouse.move(8, 8)
  await page.mouse.move(16, 16)
  const wokeAt = Date.now()
  const awakeDeadline = wokeAt + 3000
  while ((await submits()) === awakeFrom && Date.now() < awakeDeadline) await pause(100)
  if ((await submits()) === awakeFrom) {
    problems.push('knobs: a mouse move woke the scene but its canvas submitted no GPU work, so rest was not exercised')
    return
  }
  await pause(Math.max(0, wokeAt + KNOBS_RESTS_AFTER_MS - Date.now()))
  let drawn = 0
  while (Date.now() < wokeAt + REST_DEADLINE_MS) {
    const from = await submits()
    await pause(QUIET_MS)
    drawn = (await submits()) - from
    if (drawn === 0) return
  }
  problems.push(`knobs kept drawing at rest: ${drawn} GPU submits in ${QUIET_MS} ms, ${Math.round((Date.now() - wokeAt) / 1000)} s after the last input`)
}

const STEPS = [touchDialDragHolds, touchScrollsPastSurface, knobsPowerToggles, dialDragLeavesSlab, knobsRestsIdle]
export const knobsCases = STEPS.map((step) => step.name)

// Runs each Knobs case the run includes on one touch-enabled load, each as
// its own case through `ctx.runCase`. A load per case added about 70 s to a
// lab run on CI's software WebGPU (2026-12-16: the one-flight fault run went
// from 220 s to 292 s).
export async function walkKnobs(ctx) {
  const steps = STEPS.filter((step) => ctx.runs(step.name))
  if (steps.length === 0) return
  await ctx.timed('knobs load', () => ctx.go('knobs', { hasTouch: true }), steps[0].name)
  for (const step of steps) await ctx.runCase(step.name, () => step(ctx))
}
