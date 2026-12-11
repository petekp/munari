// Canvas move check — a lifted /gpu Surface stays where it is drawn, and
// takes the pointer there, after its canvas or its page slot moves with no
// scroll event, resize or draw to report it (decisions/surface.md #42).
//
// The fault, measured 2026-12-10 on m2 (Chrome 159): after an 80 px layout
// shift above the canvas, the native route's host stayed at the button's old
// place and a trusted click on the drawn button reached nothing. A 120 px
// scroll of a canvas taller than the viewport did the same. A 40 px shift of
// the slot alone left the content drawn at its old place. A scroll after a
// device-scale change resized the renderer's store, which clears it, and no
// draw followed within 500 ms. A lifted Surface whose slot was hidden before
// it unmounted kept its placement watch, and the page's frame loop with it.
// A lifted Surface whose canvasId moved it to another canvas had no watch
// there: the page requested no frames, and a slot shift drew nothing.
// `canvasMoveFixture.tsx` holds the page; `run.mjs` owns the browser.

import assert from 'node:assert/strict'
import { waitForCanvasCondition } from '../gpuSettle.mjs'
import { fixturePagePlugin } from './helpers.mjs'

export const canvasMoveFixturePlugin = fixturePagePlugin('gpu-runtime-canvas-move', { '/__canvas-move.html': 'canvasMoveFixture.tsx' }, '#0b0d10')

const settle = (page, frames) => page.evaluate((count) => new Promise((resolve) => {
  let left = count
  const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
  requestAnimationFrame(step)
}), frames)

const waitForMoveCanvas = (page, label, condition, args) =>
  waitForCanvasCondition(page, () => page.evaluate(() => window.canvasMoveProof.stats()), label, condition, { args })

const slotBox = (page) => page.$eval('#slot', (el) => {
  const r = el.getBoundingClientRect()
  return { x: r.x, y: r.y }
})

// Where the native route's host stands against the slot. A move must leave it
// unchanged before the pointer moves: a pointer move onto the content draws,
// and that draw re-places the host, so a click alone cannot show it lagged.
const hostOffset = (page) => page.evaluate(() => {
  const host = document.getElementById('btn')?.closest('canvas')?.getBoundingClientRect()
  const slot = document.getElementById('slot')?.getBoundingClientRect()
  return host && slot ? [Math.round(host.left - slot.left), Math.round(host.top - slot.top)] : null
})

// Records, by frame, each resize of a WebGPU canvas's store and each draw into
// one. A resize clears the store, so one in a frame with no draw shows a cleared
// canvas. A screenshot cannot show this: taking one runs a frame that draws.
const recordStoreResizes = () => {
  const gpuCanvases = new WeakSet()
  const getContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    if (type === 'webgpu') gpuCanvases.add(this)
    return getContext.call(this, type, ...rest)
  }
  const width = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width')
  const record = { resizes: [], draws: [], drawsBy: {} }
  Object.defineProperty(HTMLCanvasElement.prototype, 'width', {
    get: width.get,
    set(value) {
      if (gpuCanvases.has(this) && value !== width.get.call(this)) record.resizes.push(document.timeline.currentTime)
      width.set.call(this, value)
    },
  })
  const getCurrentTexture = GPUCanvasContext.prototype.getCurrentTexture
  GPUCanvasContext.prototype.getCurrentTexture = function () {
    record.draws.push(document.timeline.currentTime)
    const canvas = this.canvas.closest('[data-canvas]')?.dataset.canvas
    if (canvas) record.drawsBy[canvas] = (record.drawsBy[canvas] ?? 0) + 1
    return getCurrentTexture.call(this)
  }
  window.storeResizes = record
}

async function openLifted(browser, baseUrl, query, errors, beforeLoad, rides = true) {
  const page = await browser.newPage()
  if (beforeLoad) await page.evaluateOnNewDocument(beforeLoad)
  await page.setViewport({ width: 900, height: 700, deviceScaleFactor: 1 })
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
  await page.goto(`${baseUrl}/__canvas-move.html${query}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.canvasMoveProof?.ready, { timeout: 20_000 })
  await page.mouse.move(5, 690)
  await page.evaluate(() => window.canvasMoveProof.lift())
  await waitForMoveCanvas(page, 'Canvas move lift', (rides) => window.canvasMoveProof.presentation === 'scene' && (!rides || window.canvasMoveProof.riding()), [rides])
  await settle(page, 30)
  return page
}

/**
 * Move the canvas or the slot, then click where the slot says the button is.
 * The click must reach the button as the browser's own trusted click, through
 * the native route's host, so the host stands where the button is drawn.
 */
async function clickAfterMove(browser, baseUrl, label, query, move, expectDraw, errors) {
  const page = await openLifted(browser, baseUrl, query, errors, recordStoreResizes)
  try {
    const before = await slotBox(page)
    const btn = await page.$eval('#btn', (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })
    const offset = { x: btn.x - before.x, y: btn.y - before.y }
    const hostBefore = await hostOffset(page)
    const drawsBefore = await page.evaluate(() => window.storeResizes.draws.length)
    await page.evaluate(move)
    await settle(page, 5)
    const after = await slotBox(page)
    const draws = (await page.evaluate(() => window.storeResizes.draws.length)) - drawsBefore
    assert.notDeepEqual(after, before, `${label}: the move did not move the slot`)
    if (expectDraw === 'some') assert.ok(draws > 0, `${label}: the slot moved against the canvas and no draw followed, so the content stays drawn at its old place`)
    if (expectDraw === 'none') assert.equal(draws, 0, `${label}: the canvas moved with its slot and drew ${draws} frames; a scroll in an active scroll window only moves the pointer host (decisions/surface.md #86)`)
    const hostAfter = await hostOffset(page)
    assert.deepEqual(hostAfter, hostBefore, `${label}: the native route's host stood at ${hostBefore} from the slot before the move and ${hostAfter} after it`)
    const clicks = await clickDrawnButton(page, label, after, offset)
    return { moved: { x: after.x - before.x, y: after.y - before.y }, draws, clicks }
  } finally {
    await page.close()
  }
}

/** Clicks where the slot says the button is, as the browser's own trusted click. */
async function clickDrawnButton(page, label, slot, offset) {
  await page.mouse.move(slot.x + offset.x, slot.y + offset.y)
  await page.mouse.down()
  await page.mouse.up()
  await settle(page, 5)
  const seen = await page.evaluate(() => ({ clicks: window.canvasMoveProof.clicks, riding: window.canvasMoveProof.riding() }))
  assert.ok(seen.riding, `${label}: the native route stopped riding, so the click proves nothing about its host`)
  assert.deepEqual(seen.clicks, [true], `${label}: a click on the drawn button gave it ${JSON.stringify(seen.clicks)}, expected one trusted click`)
  return seen.clicks.length
}

// The card's background, inside its padding, read off the page as composited.
// Neither the page slot nor a canvas that drew nothing shows it.
const CARD_RGB = [0xe8, 0xe8, 0xf0]
const CARD_LEVELS = 12
const cardShown = async (page) => {
  const slot = await slotBox(page)
  const shot = await page.screenshot({ clip: { x: slot.x + 8, y: slot.y + 8, width: 1, height: 1 }, captureBeyondViewport: false, encoding: 'base64' })
  const rgb = await page.evaluate(async (data) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + data
    await image.decode()
    const context = new OffscreenCanvas(1, 1).getContext('2d')
    context.drawImage(image, 0, 0)
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, shot)
  return { rgb, shown: rgb.every((value, i) => Math.abs(value - CARD_RGB[i]) <= CARD_LEVELS) }
}

/**
 * A lifted Surface whose canvasId changes is drawn by its new canvas once
 * that canvas lifts it, and watched there: a slot shift draws there and not
 * on the canvas it left. On HTML-in-canvas the click lands through the native
 * route's host; snapDOM has no native route.
 */
async function moveBetweenCanvases(browser, baseUrl, engine, errors) {
  const label = `move between canvases (${engine})`
  const rides = engine === 'native'
  const page = await openLifted(browser, baseUrl, rides ? '?move' : '?move&engine=snapdom', errors, recordStoreResizes, rides)
  try {
    const btn = await page.$eval('#btn', (el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })
    const start = await slotBox(page)
    const offset = { x: btn.x - start.x, y: btn.y - start.y }
    await page.evaluate(() => window.canvasMoveProof.moveTo('move-b'))
    await waitForMoveCanvas(page, label, (rides) => (window.storeResizes.drawsBy['move-b'] ?? 0) > 0 && window.canvasMoveProof.presentation === 'scene' && (!rides || window.canvasMoveProof.riding()), [rides])
    await settle(page, 30)
    const card = await cardShown(page)
    assert.ok(card.shown, `${label}: the card's background reads ${card.rgb} after the move, so neither the page nor the new canvas draws it`)
    const before = await page.evaluate(() => ({ ...window.storeResizes.drawsBy }))
    await page.evaluate(() => { document.getElementById('slot').style.left = '120px' })
    await settle(page, 5)
    const after = await page.evaluate(() => ({ ...window.storeResizes.drawsBy }))
    const drew = (canvas) => (after[canvas] ?? 0) - (before[canvas] ?? 0)
    assert.ok(drew('move-b') > 0, `${label}: the slot moved against its new canvas and that canvas drew nothing, so the content stays drawn at its old place`)
    assert.equal(drew('move-a'), 0, `${label}: the canvas the Surface left drew ${drew('move-a')} frames for its slot shift`)
    const clicks = rides ? await clickDrawnButton(page, label, await slotBox(page), offset) : null
    return { card: card.rgb, draws: { 'move-a': drew('move-a'), 'move-b': drew('move-b') }, clicks }
  } finally {
    await page.close()
  }
}

/** After a device-scale change and a scroll, the store resizes only in a frame that draws into it. */
async function scaleThenScroll(browser, baseUrl, errors) {
  const page = await openLifted(browser, baseUrl, '?tall', errors, recordStoreResizes)
  try {
    const mark = await page.evaluate(() => ({ resizes: window.storeResizes.resizes.length, draws: window.storeResizes.draws.length }))
    await page.setViewport({ width: 900, height: 700, deviceScaleFactor: 2 })
    await settle(page, 10)
    await page.evaluate(() => window.scrollBy(0, 30))
    await settle(page, 10)
    const { resizes, draws } = await page.evaluate((m) => ({
      resizes: window.storeResizes.resizes.slice(m.resizes),
      draws: window.storeResizes.draws.slice(m.draws),
    }), mark)
    const undrawn = resizes.filter((frame) => !draws.includes(frame))
    assert.deepEqual(undrawn, [], `scale then scroll: the store resized in frames ${undrawn} with no draw, which leaves the canvas cleared`)
    return { resizes: resizes.length, draws: draws.length }
  } finally {
    await page.close()
  }
}

/** A lifted Surface that unmounts while hidden leaves no frame loop behind. */
async function removeHidden(browser, baseUrl, errors) {
  const page = await openLifted(browser, baseUrl, '', errors)
  try {
    await page.evaluate(() => { document.getElementById('slot').style.display = 'none' })
    await settle(page, 5)
    await page.evaluate(() => window.canvasMoveProof.remove())
    await settle(page, 30)
    const frames = await page.evaluate(() => new Promise((resolve) => {
      let count = 0
      const request = window.requestAnimationFrame
      window.requestAnimationFrame = (callback) => { count++; return request.call(window, callback) }
      setTimeout(() => { window.requestAnimationFrame = request; resolve(count) }, 500)
    }))
    assert.equal(frames, 0, `remove hidden: the page requested ${frames} frames in 500 ms after a hidden lifted Surface unmounted, so its placement watch outlived it`)
    return { frames }
  } finally {
    await page.close()
  }
}

export async function checkCanvasMove(browser, baseUrl) {
  const errors = []
  const shift = await clickAfterMove(browser, baseUrl, 'layout shift', '', () => { document.getElementById('spacer').style.height = '80px' }, null, errors)
  const scroll = await clickAfterMove(browser, baseUrl, 'scroll', '?tall', () => window.scrollBy(0, 120), 'none', errors)
  const slot = await clickAfterMove(browser, baseUrl, 'slot shift', '?tall', () => { document.getElementById('slot').style.left = '120px' }, 'some', errors)
  const scale = await scaleThenScroll(browser, baseUrl, errors)
  const removed = await removeHidden(browser, baseUrl, errors)
  const moved = await moveBetweenCanvases(browser, baseUrl, 'native', errors)
  const movedSnapdom = await moveBetweenCanvases(browser, baseUrl, 'snapdom', errors)
  assert.deepEqual(errors, [], `canvas move errors: ${errors.join('; ')}`)
  return { shift, scroll, slot, scale, removed, moved, movedSnapdom }
}
