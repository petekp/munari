// Scroll draws — counts the frames a resting canvas draws for a scroll, on both
// bindings, and checks that app code in the scene sees where the scroll ended.
//
// The law (docs/decisions/canvas-frames.md #153): a scroll that
// carries or crosses a canvas whose scene runs app code draws one frame for each
// page frame, and so does one that moves a canvas whose scene shows its place in
// the window. Any other scroll draws nothing, and the live content for the
// pointer still follows its mesh. A canvas that comes back into the window shows
// what it missed.
//
// Every rule is also taken out once in each run. sourcePatches.mjs serves the
// library with the faults below asleep, and `__scrollDrawsFault` wakes one. The
// same check must then fail, or it proves nothing.
//
// The settle before each scroll counts one drawn frame as 100 ms of canvas
// clock, the longest a frame can advance it (decisions.md #114).
//
// Ownership: scrollDrawsFixture.tsx owns the pages; run.mjs owns the browser.

import assert from 'node:assert/strict'
import { waitForCanvasSettle } from '../gpuSettle.mjs'

const STEPS = 8
const STEP_PX = 10
// The page's own last paint and its trailing upload (decisions.md #60).
const SPARE_FRAMES = 2
const LONGEST_FRAME_MS = 100
const SETTLE_BUDGET_MS = 6000
// Just past the canvas. Further down, its Surface sleeps and would draw nothing under any rule.
const PAST_CANVAS_PX = 600
const WINDOW = { width: 900, height: 700, deviceScaleFactor: 1 }

function drawsEachStep(run, label) {
  assert.ok(run.draws >= STEPS && run.draws <= STEPS + SPARE_FRAMES, `${label}: drew ${run.draws} frames for ${STEPS} scrolls`)
  assert.equal(run.mostInOneFrame, 1, `${label}: drew ${run.mostInOneFrame} times in one page frame`)
  assert.equal(run.worstLag, 0, `${label}: app code was ${run.worstLag} px behind the scroll`)
}

function drawsNothing(run, label) {
  assert.ok(run.draws <= SPARE_FRAMES, `${label}: drew ${run.draws} frames for ${STEPS} scrolls`)
}

function followsWithoutDrawing(run, label) {
  drawsNothing(run, label)
  assert.equal(run.cardDrift, 0, `${label}: the live card stands ${run.cardDrift} px from its mesh`)
}

function drawsOnce(run, label) {
  assert.ok(run.draws >= 1 && run.draws <= 1 + SPARE_FRAMES, `${label}: drew ${run.draws} frames for ${STEPS} scrolls`)
}

function catchesUp(run, label) {
  assert.ok(run.draws >= 1 && run.draws <= 1 + SPARE_FRAMES, `${label}: drew ${run.draws} frames when the canvas came into the window`)
  assert.equal(run.worstLag, 0, `${label}: app code was ${run.worstLag} px behind the scroll`)
}

// What each layout must draw. `faults` names the rules to take out, by binding.
const CASES = [
  { layout: 'over', says: 'a box over the canvas', check: drawsEachStep, renderers: ['gpu', 'three'], faults: { gpu: ['box-ignored', 'draw-per-event'], three: ['box-ignored'] } },
  { layout: 'long', says: 'a box over a canvas longer than the window', check: drawsEachStep, renderers: ['gpu'], faults: { gpu: ['box-ignored'] } },
  { layout: 'beside', says: 'a box beside the canvas', check: drawsNothing, renderers: ['gpu', 'three'], faults: { gpu: ['box-anywhere'], three: ['box-anywhere'] } },
  { layout: 'empty', says: 'a box over a canvas with no Surface', check: drawsNothing, renderers: ['gpu', 'three'], faults: { gpu: ['place-always-shown'], three: ['no-surfaces'] } },
  { layout: 'quiet-over', says: 'a box over the canvas, with no app code in the scene', check: drawsNothing, renderers: ['gpu', 'three'], faults: { gpu: ['place-always-shown'], three: ['place-always-shown'] } },
  { layout: 'page', says: 'the page, with app code in the scene', check: drawsEachStep, renderers: ['gpu', 'three'], faults: { gpu: ['app-code-ignored'], three: ['app-code-ignored'] } },
  { layout: 'page', from: PAST_CANVAS_PX, says: 'the page, with the canvas outside the window', check: drawsNothing, renderers: ['gpu', 'three'], faults: { gpu: ['draw-out-of-view'], three: ['draw-out-of-view'] } },
  { layout: 'pinned', from: PAST_CANVAS_PX, says: 'the page, with a card fixed to the window and the canvas outside it', check: drawsNothing, renderers: ['gpu'], faults: { gpu: ['draw-out-of-view'] } },
  { layout: 'quiet', says: 'the page, with no app code in the scene', check: followsWithoutDrawing, renderers: ['gpu', 'three'], faults: { gpu: ['place-always-shown'], three: ['place-always-shown', 'content-left-behind'] } },
  { layout: 'view', says: 'the page, with a view and no app code', check: drawsNothing, renderers: ['gpu'], faults: { gpu: ['view-always-draws'] } },
  { layout: 'view-below', says: 'the page, with a view that comes into the window', check: drawsOnce, renderers: ['gpu'], faults: { gpu: ['view-edge-ignored', 'view-always-draws'] } },
  { layout: 'lit', says: 'the page, with a lit finish and no app code', check: drawsEachStep, renderers: ['three'], faults: { three: ['light-ignored'] } },
  { layout: 'drawer', says: 'a box in a closed drawer, which then opens', opens: true, check: catchesUp, renderers: ['gpu', 'three'], faults: { three: ['change-forgotten'] } },
]

// Runs in the page before its scripts: counts draws by page frame.
function countDraws() {
  const counts = { frame: 0, draws: 0, inThisFrame: 0, mostInOneFrame: 0 }
  window.__scrollDraws = counts
  const nextFrame = () => {
    counts.frame++
    counts.inThisFrame = 0
    requestAnimationFrame(nextFrame)
  }
  requestAnimationFrame(nextFrame)
  const getCurrentTexture = GPUCanvasContext.prototype.getCurrentTexture
  GPUCanvasContext.prototype.getCurrentTexture = function () {
    counts.draws++
    counts.inThisFrame++
    counts.mostInOneFrame = Math.max(counts.mostInOneFrame, counts.inThisFrame)
    return getCurrentTexture.call(this)
  }
}

const readCanvas = (page) => () => page.evaluate((frameMs) => {
  const { draws } = window.__scrollDraws
  return { renderCount: draws + 1, workClaims: 0, elapsedMs: draws * frameMs, framePending: window.__scrollDrawsPage.framePending() }
}, LONGEST_FRAME_MS)

// Each step in a box sends four scroll events more than Chrome does, as script can.
async function scrollInSteps(page, { from = 0 }) {
  return page.evaluate(async ({ from, steps, stepPx }) => {
    const { seen, offset, cardTop, framePending } = window.__scrollDrawsPage
    const cardStart = cardTop()
    const counts = window.__scrollDraws
    const box = document.querySelector('[data-box]')
    const scroller = box ?? document.scrollingElement
    const twoPageFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const before = counts.draws
    counts.mostInOneFrame = 0
    let worstLag = 0
    for (let step = 1; step <= steps; step++) {
      scroller.scrollTop = from + step * stepPx
      if (box) for (let event = 0; event < 4; event++) box.dispatchEvent(new Event('scroll'))
      // fixed-wait: Chrome sends the scroll event and draws within these two frames, and a canvas that draws nothing tells nobody
      await twoPageFrames()
      while (framePending()) await twoPageFrames()
      if (seen.offset !== null) worstLag = Math.max(worstLag, Math.abs(offset() - seen.offset))
    }
    if (offset() !== from + steps * stepPx) throw new Error(`The scroll ended at ${offset()} px`)
    return { draws: counts.draws - before, mostInOneFrame: counts.mostInOneFrame, worstLag, cardDrift: cardTop() - cardStart }
  }, { from, steps: STEPS, stepPx: STEP_PX })
}

async function measure(page, testCase, label, fault) {
  const { from = 0, opens } = testCase
  const settle = (when) => waitForCanvasSettle(page, readCanvas(page), `${label}, ${when}`, SETTLE_BUDGET_MS)
  // An open drawer draws what an earlier run left undrawn.
  await page.evaluate((top) => {
    window.__scrollDrawsFault = null
    window.__scrollDrawsPage.moveDrawer(true)
    const scroller = document.querySelector('[data-box]') ?? document.scrollingElement
    scroller.scrollTop = top
  }, from)
  await settle('before the scroll')
  if (opens) {
    await page.evaluate(() => window.__scrollDrawsPage.moveDrawer(false))
    await settle('after the drawer closed')
  }
  await page.evaluate((name) => { window.__scrollDrawsFault = name }, fault)
  const run = await scrollInSteps(page, testCase)
  if (!opens) {
    await settle('after the scroll')
    return run
  }
  drawsNothing(run, label)
  const before = await page.evaluate(() => window.__scrollDraws.draws)
  await page.evaluate(() => window.__scrollDrawsPage.moveDrawer(true))
  await settle('after the drawer opened')
  return page.evaluate((before) => {
    const { seen, offset } = window.__scrollDrawsPage
    return { draws: window.__scrollDraws.draws - before, worstLag: Math.abs(offset() - seen.offset) }
  }, before)
}

async function openCase(browser, baseUrl, renderer, { layout }) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  await page.setViewport(WINDOW)
  await page.evaluateOnNewDocument(countDraws)
  await page.goto(`${baseUrl}/__scroll-draws__.html?renderer=${renderer}&layout=${layout}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__scrollDrawsPage?.seen.shown === true, { timeout: 30_000 })
  return { page, errors }
}

function failsOn({ check }, run, label) {
  try {
    check(run, label)
    return false
  } catch (error) {
    if (error instanceof assert.AssertionError) return true
    throw error
  }
}

/** Runs every layout on both bindings, then again with each of its rules taken out. */
export async function checkScrollDraws(browser, baseUrl) {
  for (const testCase of CASES) for (const renderer of testCase.renderers) {
    const label = `${renderer}: ${testCase.says}`
    const { page, errors } = await openCase(browser, baseUrl, renderer, testCase)
    for (const fault of [null, ...(testCase.faults[renderer] ?? [])]) {
      const run = await measure(page, testCase, label, fault)
      console.log(`gpu-scroll-sync: ${label}${fault ? ` with the fault ${fault}` : ''}: ${JSON.stringify(run)}`)
      assert.deepEqual(errors, [], `${label}: unexpected browser errors`)
      if (!fault) testCase.check(run, label)
      else assert.ok(failsOn(testCase, run, label), `${label}: the check passed with the fault ${fault}: ${JSON.stringify(run)}`)
    }
    await page.close()
  }
}
