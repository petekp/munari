// Flight's flick cases for gate:lab-interactions, with a mouse and a finger.

import { waitForFlightBoardAtRest } from '../flightBoard.mjs'
import { columnOf } from './flight-aim.mjs'

// A flick lands in the column it is aimed at, in the slot level with the
// hand. The hand moves 15 px right and 8 px down a frame at 60 Hz, and lets
// go 25 ms after its last move, as a release that trails the last coalesced
// move does; the events carry those times whatever the harness's own
// latency. Released 200 px short of Queue's right edge, the throw carries it
// into Today only if the release keeps the hand's speed: an estimate cut to
// a third by the late release stops short. The downward part of the throw
// would carry the aim about 240 px lower, so a slot taken from the aim
// instead of the hand lands too low.
const FLICK_FRAME_MS = 1000 / 60
const FLICK_STEP_PX = 15
const FLICK_DROP_PX = 8
const FLICK_RELEASE_LAG_MS = 25
const FLICK_SHORT_OF_EDGE_PX = 200

async function flick(ctx, pointer) {
  const { go, problems } = ctx
  await go('flight', pointer === 'touch' ? { hasTouch: true } : undefined)
  await waitForFlightBoardAtRest(ctx.page)
  const thrown = await ctx.page.$eval('[data-col="queue"] .l14-card', (element) => element.dataset.card)
  const layout = await ctx.page.evaluate((id) => {
    const title = document.querySelector(`.l14-card[data-card="${id}"] h3`).getBoundingClientRect()
    const queue = document.querySelector('[data-col="queue"] ul').getBoundingClientRect()
    const today = document.querySelector('[data-col="today"] ul').getBoundingClientRect()
    return { from: { x: title.x + title.width / 2, y: title.y + title.height / 2 }, queueRight: queue.right, todayLeft: today.left }
  }, thrown)
  const release = { x: layout.queueRight - FLICK_SHORT_OF_EDGE_PX, y: layout.from.y + 60 }
  const start = { x: release.x - 6 * FLICK_STEP_PX, y: release.y - 6 * FLICK_DROP_PX }
  const levelSlot = await ctx.page.evaluate((y) => [...document.querySelectorAll('[data-col="today"] .l14-slot')]
    .filter((slot) => { const box = slot.getBoundingClientRect(); return box.top + box.height / 2 <= y }).length, release.y)
  if (!(layout.todayLeft > layout.queueRight)) {
    problems.push(`flight: Today is not to the right of Queue at this viewport, so a ${pointer} flick was not checked`)
    return
  }
  const cdp = await ctx.page.createCDPSession()
  let clock = Date.now()
  const at = (ms) => (clock += ms) / 1000
  const send = pointer === 'touch'
    ? (phase, point, ms) => cdp.send('Input.dispatchTouchEvent', {
        type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[phase],
        touchPoints: phase === 'up' ? [] : [{ id: 0, x: point.x, y: point.y }],
        timestamp: at(ms),
      })
    : (phase, point, ms) => cdp.send('Input.dispatchMouseEvent', {
        type: { down: 'mousePressed', move: 'mouseMoved', up: 'mouseReleased' }[phase],
        x: point.x, y: point.y, button: 'left', buttons: phase === 'up' ? 0 : 1, clickCount: 1,
        timestamp: at(ms),
      })
  if (pointer === 'mouse') await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: layout.from.x, y: layout.from.y, button: 'none', buttons: 0, timestamp: at(0) })
  await send('down', layout.from, FLICK_FRAME_MS)
  for (let step = 1; step <= 4; step++) {
    await send('move', { x: layout.from.x + ((start.x - layout.from.x) * step) / 4, y: layout.from.y + ((start.y - layout.from.y) * step) / 4 }, FLICK_FRAME_MS)
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
  const held = await ctx.page.waitForFunction((id) => {
    const slot = document.querySelector(`.l14-slot:has(.l14-card[data-card="${id}"]) [data-gpu-page-slot]`)
    return window.__flight?.flights.get(id)?.mode === 'held' && Boolean(slot) && getComputedStyle(slot).visibility === 'hidden'
  }, { timeout: 5_000 }, thrown).then(() => true, () => false)
  clock = Math.max(clock, Date.now())
  for (let step = 1; step <= 6; step++) {
    await send('move', { x: start.x + step * FLICK_STEP_PX, y: start.y + step * FLICK_DROP_PX }, FLICK_FRAME_MS)
  }
  await send('up', release, FLICK_RELEASE_LAG_MS)
  if (!held) {
    problems.push(`flight: a ${pointer} drag did not put ${thrown} in the scene, so its flick was not checked`)
    return
  }
  const landed = await ctx.page.waitForFunction(() => !window.__flight, { timeout: 5_000 }).then(() => true, () => false)
  if (!landed) {
    problems.push(`flight: ${thrown}, ${pointer}-flicked, was still in the air 5 s after the release`)
    return
  }
  await waitForFlightBoardAtRest(ctx.page)
  const column = await columnOf(ctx.page, thrown)
  if (column !== 'today') {
    problems.push(`flight: ${thrown}, ${pointer}-flicked toward Today and released over Queue, landed in ${column}`)
    return
  }
  const slot = await ctx.page.evaluate((id) => [...document.querySelectorAll('[data-col="today"] .l14-slot .l14-card')].findIndex((card) => card.dataset.card === id), thrown)
  if (slot !== levelSlot) problems.push(`flight: ${thrown}, ${pointer}-flicked into Today, landed in slot ${slot + 1}, not slot ${levelSlot + 1} level with the release`)
}

export const flickLandsWhereAimed = (ctx) => flick(ctx, 'mouse')
export const touchFlickLandsWhereAimed = (ctx) => flick(ctx, 'touch')
