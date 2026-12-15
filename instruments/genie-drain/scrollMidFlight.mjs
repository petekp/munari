// Scroll mid-flight — the pose-flash control that scrolls the page under the
// fixed Genie canvas after the first scene draw.
//
// The law: a flight places its sheet from the desk's live centre each frame,
// so a scroll carries the sheet with the page. The control appends room below
// the page, scrolls once the scene has drawn, and returns the placement error
// pose-flash recorded for each later draw (CSS px from the figure's native
// rectangle, read where the scroll moved it). Before 2026-12-12 a flight kept
// the client point it took off from and stayed where the page had been.
// The expected rectangle is the native one measured before the press, moved
// by the scroll: the native figure's own rect changes once its window lifts,
// and every control failed when it was read live (2026-12-12).
//
// Ownership: pose-flash.mjs owns the page, the draw records and the limit.

import assert from 'node:assert/strict'

/** Far past the 0.25 CSS px placement limit, so a sheet left behind cannot pass. */
const SCROLL_PX = 120
const DRAWS_AFTER_SCROLL = 3

/** The lab clips html, body and #root to the viewport; this lets the document scroll, before the native rectangle is measured. */
export function letDocumentScroll(page) {
  return page.evaluate(() => {
    for (const element of [document.documentElement, document.body, document.getElementById('root')]) {
      if (element) Object.assign(element.style, { height: 'auto', overflow: 'visible' })
    }
  })
}

/** Rethrows a wait's timeout with the wait's name and the draws recorded by then. */
function namedTimeout(page, wait) {
  return async (error) => {
    if (error.name !== 'TimeoutError') throw error
    const draws = await page.evaluate(() => window.__fixedPose.draws.map(({ id, writing, pageHeld }) => ({ id, writing, pageHeld })))
    throw new Error(`${wait} timed out with ${draws.length} draws recorded: ${JSON.stringify(draws.slice(-6))}`, { cause: error })
  }
}

/** Scrolls the page after the first scene draw and requires every later draw to keep the figure within limitPx of its native rectangle. */
export async function checkScrollMidFlight(page, { deadlineMs, limitPx }) {
  await page.waitForFunction(() => window.__fixedPose.draws.some((draw) => draw.writing && !draw.pageHeld), { timeout: deadlineMs })
    .catch(namedTimeout(page, 'The wait for a scene draw before the scroll'))
  const { after, scrollY } = await page.evaluate((px) => {
    const room = document.createElement('div')
    room.style.height = `${px * 2}px`
    document.body.append(room)
    const after = window.__fixedPose.draws.length
    window.scrollBy(0, px)
    return { after, scrollY: window.scrollY }
  }, SCROLL_PX)
  await page.waitForFunction(
    ({ after, count }) => window.__fixedPose.draws.filter((draw) => draw.id > after && draw.writing).length >= count,
    { timeout: deadlineMs },
    { after, count: DRAWS_AFTER_SCROLL },
  ).catch(namedTimeout(page, `The wait for ${DRAWS_AFTER_SCROLL} scene draws after the scroll`))
  const placements = await page.evaluate(
    (after) => window.__fixedPose.draws.filter((draw) => draw.id > after && draw.writing).map((draw) => draw.placement),
    after,
  )
  assert.equal(scrollY, SCROLL_PX, 'The page must scroll during the flight')
  const kept = placements.every((placement) => Number.isFinite(placement) && placement <= limitPx)
  assert.ok(kept, `After a ${SCROLL_PX} px scroll mid-flight the figure must stay within ${limitPx} CSS px of its native rectangle: ${placements.map((p) => p.toFixed(2)).join(', ')} px`)
  return { scrollY, placements }
}
