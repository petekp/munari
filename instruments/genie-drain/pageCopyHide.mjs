// Page-copy hide timing — when does a genie window's DOM copy leave the desk?
//
// The shadow gate may judge the airborne sheet only after the page copy is
// gone, or the strip it reads is the DOM's own shadow. It once sampled
// data-away at a fixed 200ms after the click and failed on the hosted runner,
// which delivers 3 screencast frames where m2 delivers 27. The hide is now
// observed when it happens, and the caller starts its judged stretch there.
//
// The hide is named by page frame, as the reveal is (reverseHandoff.mjs): the
// last frame whose clock tick had run. It first paints in that frame or in the
// next one. A hide that never comes within the caller's count of page frames is
// a real failure. That limit was 1000 ms until 2026-12-30, and a healthy flight
// missed it on a page that took 300 ms to draw a frame.

/** Start watching for the slot's `data-away` to become 'true'. Call before the click, on a page whose clock runs. */
export function watchPageCopyHide(page, win) {
  return page.evaluate((id) => {
    window.__pageCopyHideFrame = null
    const slot = document.querySelector(`.gen-slot[data-win="${id}"]`)
    new MutationObserver((_, observer) => {
      if (slot.dataset.away !== 'true') return
      window.__pageCopyHideFrame = window.__screencastClock.current()
      observer.disconnect()
    }).observe(slot, { attributes: true, attributeFilter: ['data-away'] })
  }, win)
}

/** The page frame of the hide, or null when it has not come by page frame `lastFrame`. */
export async function pageCopyHideFrame(page, lastFrame) {
  await page.waitForFunction(
    (last) => window.__pageCopyHideFrame !== null || window.__screencastClock.current() >= last,
    { timeout: 0 },
    lastFrame,
  )
  return page.evaluate(() => window.__pageCopyHideFrame)
}
