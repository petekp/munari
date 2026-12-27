// Raised cards on a scroll — measures how far a card 60 px above the page moves
// against the page between two steps of a 640 px scroll.
//
// The law: a card off the page's plane is drawn from the camera, and the camera
// moves with the scroll (packages/react/src/gpu/canvasCamera.ts), so the card
// slides against the page a little on each step and never jumps. Each step must
// draw a frame. A step that draws none measured nothing and fails in its own
// words, not as a jump.
//
// The largest step was 0.5 px, and 5.75 px with the camera over the canvas, where
// each jump of the canvas moved the card (M5, headless Chrome 159 at 2x,
// 2026-12-27).
//
// Ownership: stripeScore.ts reads the stripes and compares the pictures;
// run.mjs owns the browser and the report.

import assert from 'node:assert/strict'
import { waitForCanvasFrameAfter, waitForCanvasSettle } from '../gpuSettle.mjs'
import { decodePng } from '../quality/png.mjs'
import { cardSteps, createStripeLagScorer } from './stripeScore.ts'

const STEPS = 64
const STEP_PX = 10
// Three times the largest step with the shipped camera, and about a quarter of the jump it must catch.
const MAX_STEP_PX = 1.5
const SETTLE_BUDGET_MS = 6000
// The native stripes and the left part of each card.
const STRIPES_WIDTH = 440

/** The pixels of a PNG behind the one canvas method the stripe scorer reads. */
function asImage(png) {
  const { width, height, data } = decodePng(png)
  return {
    width,
    height,
    ctx: {
      getImageData(x, y, w, h) {
        const part = new Uint8ClampedArray(w * h * 4)
        for (let row = 0; row < h; row++) part.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4)
        return { data: part }
      },
    },
  }
}

/** Scrolls the open page's raised cards and returns their steps. `url` serves scrollFixture.tsx. */
export async function measureRaisedCards(page, url, windowHeight) {
  await page.goto(`${url}?mode=window&effects=raised`, { waitUntil: 'load' })
  await page.waitForFunction(() => {
    const stats = window.__scrollProbeStats()
    return stats.firstHidden && stats.visibleBareDom === 0
  }, { timeout: 10_000 })
  const readHost = () => page.evaluate(() => window.__scrollProbeHost())
  await waitForCanvasSettle(page, readHost, 'raised cards before the scroll', SETTLE_BUDGET_MS)
  const scorer = createStripeLagScorer(null, { width: STRIPES_WIDTH, height: windowHeight, edgeAllowance: 0 })
  const takePicture = async (scrollY) => {
    const png = await page.screenshot({ type: 'png', captureBeyondViewport: false, clip: { x: 0, y: scrollY, width: STRIPES_WIDTH, height: windowHeight } })
    return { scrollY, offsets: scorer.inspect(asImage(Buffer.from(png))).offsets }
  }
  const pictures = [await takePicture(0)]
  for (let step = 1; step <= STEPS; step++) {
    const scrollY = step * STEP_PX
    await waitForCanvasFrameAfter(page, readHost, `raised cards, the step to ${scrollY} px`, () => page.evaluate((y) => window.scrollTo(0, y), scrollY))
    assert.equal(await page.evaluate(() => window.scrollY), scrollY, `raised cards: the page did not scroll to ${scrollY} px`)
    pictures.push(await takePicture(scrollY))
  }
  return cardSteps(pictures, windowHeight)
}

export function assertCardsHold({ largest }) {
  assert.ok(largest <= MAX_STEP_PX, `a raised card moved ${largest} px against the page in one ${STEP_PX} px step, over ${MAX_STEP_PX} px`)
}
