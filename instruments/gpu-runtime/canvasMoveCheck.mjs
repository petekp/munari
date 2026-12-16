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
// `getCanvasViewport` on either binding, read by a pointer handler after an
// idle in-flow canvas moved, must give the canvas's rect as it stands then.
// A root demand canvas whose frame callback read its viewport drew no frame
// after an 80 px shift, so what it placed by that read stayed at the old
// place (r2-followups, 2026-12-12).
// `canvasMoveFixture.tsx` holds the page; `run.mjs` owns the browser.

import assert from 'node:assert/strict'
import { waitForCanvasCondition, waitForCanvasFrameAfter } from '../gpuSettle.mjs'
import { fixturePagePlugin } from './helpers.mjs'

export const canvasMoveFixturePlugin = fixturePagePlugin('gpu-runtime-canvas-move', { '/__canvas-move.html': 'canvasMoveFixture.tsx' }, '#0b0d10')

const settle = (page, frames) => page.evaluate((count) => new Promise((resolve) => {
  let left = count
  const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
  requestAnimationFrame(step)
}), frames)

const readMoveStats = (page) => () => page.evaluate(() => window.canvasMoveProof.stats())
const waitForMoveCanvas = (page, label, condition, args) => waitForCanvasCondition(page, readMoveStats(page), label, condition, { args })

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

export async function openLifted(browser, baseUrl, query, errors, beforeLoad, rides = true) {
  const page = await browser.newPage()
  if (beforeLoad) await page.evaluateOnNewDocument(beforeLoad)
  await page.setViewport({ width: 900, height: 700, deviceScaleFactor: 1 })
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
  await page.goto(`${baseUrl}/__canvas-move.html${query}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.canvasMoveProof?.ready, { timeout: 20_000 })
  await page.mouse.move(5, 690)
  await waitForCanvasFrameAfter(
    page,
    readMoveStats(page),
    'Canvas move lift',
    () => page.evaluate(() => window.canvasMoveProof.lift()),
    (rides) => window.canvasMoveProof.presentation === 'scene' && (!rides || window.canvasMoveProof.riding()),
    { args: [rides] },
  )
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

const VIEWPORT_SHIFT = { x: 40, y: 80 }
// A page-relative viewport (one that adds the scroll offset) equals the
// client rect until the page scrolls.
const VIEWPORT_SCROLL = 50
const near = (a, b) => Math.abs(a - b) < 0.01

const VIEWPORT_FOV = { gpu: 40, three: 40, ortho: 0 }
const VIEWPORT_CANVASES = Object.keys(VIEWPORT_FOV)

/** Each canvas's viewport against its live rect, its backing store and its camera's field of view (0 for orthographic). */
function assertViewport(label, read, fov) {
  assert.ok(read?.viewport, `${label}: getCanvasViewport returned ${JSON.stringify(read?.viewport)} for a canvas with a renderer`)
  const { viewport, rect, backing } = read
  for (const key of ['left', 'top', 'width', 'height']) {
    assert.ok(near(viewport[key], rect[key]), `${label}: the viewport's ${key} is ${viewport[key]}, but the canvas stands at ${rect[key]}`)
  }
  const cameraZ = fov === 0 ? Infinity : rect.height / 2 / Math.tan((fov * Math.PI) / 360)
  assert.ok(fov === 0 ? viewport.cameraZ === 'Infinity' : near(Number(viewport.cameraZ), cameraZ), `${label}: cameraZ is ${viewport.cameraZ}, expected ${cameraZ} for a ${rect.height} px canvas at ${fov}°`)
  assert.ok(near(viewport.dpr, backing), `${label}: dpr is ${viewport.dpr}, but the canvas holds ${backing} backing pixels per CSS pixel`)
}

/**
 * Shift the page above idle in-flow canvases, a /gpu one and two root ones, with no
 * scroll, resize or draw. A pointer handler reading `getCanvasViewport` in the
 * same task, and five frames later, must get each canvas's new rect.
 */
async function viewportAfterShift(browser, baseUrl, errors) {
  const page = await browser.newPage()
  try {
    await page.setViewport({ width: 900, height: 700, deviceScaleFactor: 2 })
    page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
    await page.goto(`${baseUrl}/__canvas-move.html?viewport`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.canvasMoveProof?.ready && window.canvasMoveProof.viewportReady(), { timeout: 20_000 })
    await settle(page, 30)
    const before = await page.evaluate(() => window.canvasMoveProof.viewports())
    for (const canvas of VIEWPORT_CANVASES) assertViewport(`viewport before the shift (${canvas})`, before[canvas], VIEWPORT_FOV[canvas])
    const framesBefore = await page.evaluate(() => window.canvasMoveProof.sceneViewportFrames())
    const sameTask = await page.evaluate((shift) => {
      document.getElementById('spacer').style.height = `${shift.y}px`
      document.getElementById('shifted').style.marginLeft = `${60 + shift.x}px`
      return window.canvasMoveProof.viewports()
    }, VIEWPORT_SHIFT)
    await settle(page, 5)
    const framesAfter = await page.evaluate(() => window.canvasMoveProof.sceneViewportFrames())
    assert.ok(framesBefore > 0, `viewport frames: the three.js canvas's frame callback never ran before the shift`)
    assert.ok(framesAfter > framesBefore, `viewport frames: the three.js canvas read its viewport in a frame and drew no frame after it moved, so what it placed by that read stays at the old place`)
    const later = await page.evaluate(() => window.canvasMoveProof.viewports())
    for (const [when, read] of [['in the shift\'s task', sameTask], ['five frames after the shift', later]]) {
      for (const canvas of VIEWPORT_CANVASES) {
        const label = `viewport ${when} (${canvas})`
        assertViewport(label, read[canvas], VIEWPORT_FOV[canvas])
        const moved = { x: read[canvas].viewport.left - before[canvas].viewport.left, y: read[canvas].viewport.top - before[canvas].viewport.top }
        assert.ok(near(moved.x, VIEWPORT_SHIFT.x) && near(moved.y, VIEWPORT_SHIFT.y), `${label}: the viewport moved ${JSON.stringify(moved)} for a ${JSON.stringify(VIEWPORT_SHIFT)} shift`)
      }
    }
    const scrolled = await page.evaluate((dy) => {
      window.scrollBy(0, dy)
      return window.canvasMoveProof.viewports()
    }, VIEWPORT_SCROLL)
    for (const canvas of VIEWPORT_CANVASES) {
      const label = `viewport in a scroll's task (${canvas})`
      assertViewport(label, scrolled[canvas], VIEWPORT_FOV[canvas])
      const moved = scrolled[canvas].viewport.top - later[canvas].viewport.top
      assert.ok(near(moved, -VIEWPORT_SCROLL), `${label}: the viewport moved ${moved} px for a ${VIEWPORT_SCROLL} px scroll`)
    }
    const pick = (read) => Object.fromEntries(VIEWPORT_CANVASES.map((canvas) => [canvas, read[canvas].viewport]))
    return { before: pick(before), sameTask: pick(sameTask), later: pick(later), scrolled: pick(scrolled), framesAfterShift: framesAfter - framesBefore }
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
  const viewport = await viewportAfterShift(browser, baseUrl, errors)
  assert.deepEqual(errors, [], `canvas move errors: ${errors.join('; ')}`)
  return { shift, scroll, slot, scale, removed, moved, movedSnapdom, viewport }
}
