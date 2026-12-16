// Knobs pointer cases for gate:lab-interactions: a click on the slab toggles
// power, a touch drag on a dial runs to its release, and the page still
// scrolls under content and canvas that allow it. Each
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

// Room to scroll in both axes. The scene's canvas is fixed over the viewport,
// so every swipe in these cases starts on the canvas.
async function addScrollRoom(page) {
  await page.addStyleTag({ content: 'html { overflow: auto !important; height: auto !important; } body { overflow: visible !important; height: auto !important; } body::after { content: ""; display: block; width: 4000px; height: 4000px; }' })
}

async function scrollAtRest(page) {
  await page.evaluate(async () => {
    let still = 0
    let last = `${scrollX},${scrollY}`
    for (let frame = 0; frame < 300 && still < 10; frame++) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      const now = `${scrollX},${scrollY}`
      still = now === last ? still + 1 : 0
      last = now
    }
  })
}

// An instant scroll ends any fling still running, so no frames need to pass.
// Waiting for rest before and after it took 8 of this file's 11 waits, each
// at least 11 animation frames: on CI's software WebGPU (2026-12-16) Knobs
// draws slowly enough that touchScrollsPastSurface took 34-37 s.
async function resetScroll(page) {
  await page.evaluate(() => scrollTo({ left: 0, top: 0, behavior: 'instant' }))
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
    const heard = { press: null, moves: 0, cancels: 0, ups: 0 }
    window.__dialHeard = heard
    let pointerId = null
    dial.addEventListener('pointerdown', (event) => { pointerId = event.pointerId; heard.press = event.isTrusted ? 'native' : 'relayed' })
    const mine = (event) => event.pointerId === pointerId
    root.addEventListener('pointermove', (event) => { if (mine(event) && event.buttons) heard.moves += 1 })
    root.addEventListener('pointercancel', (event) => { if (mine(event)) heard.cancels += 1 })
    root.addEventListener('pointerup', (event) => { if (mine(event)) heard.ups += 1 })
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
  const scrolled = await ctx.page.evaluate(() => [scrollX, scrollY])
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
    await scrollAtRest(ctx.page)
    return ctx.page.evaluate(() => [scrollX, scrollY])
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

// Runs each Knobs case the run includes on one touch-enabled load, each as
// its own case through `ctx.runCase`. A load per case added about 70 s to a
// lab run on CI's software WebGPU (2026-12-16: the one-flight fault run went
// from 220 s to 292 s).
export async function walkKnobs(ctx) {
  const steps = [touchDialDragHolds, touchScrollsPastSurface, knobsPowerToggles].filter((step) => ctx.runs(step.name))
  if (steps.length === 0) return
  await ctx.timed('knobs load', () => ctx.go('knobs', { hasTouch: true }), steps[0].name)
  for (const step of steps) await ctx.runCase(step.name, () => step(ctx))
}
