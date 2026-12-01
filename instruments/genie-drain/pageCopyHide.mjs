// Page-copy hide timing — when does a genie window's DOM copy leave the desk?
//
// The shadow gate may judge the airborne sheet only after the page copy is
// gone, or the strip it reads is the DOM's own shadow. It once sampled
// data-away at a fixed 200ms after the click and failed on the hosted runner,
// which delivers 3 screencast frames where m2 delivers 27. The hide is now
// observed when it happens, and the caller shifts its judged stretch to start
// there. A hide that never comes within the deadline is a real failure.

/** Start recording the moment the slot's `data-away` becomes 'true'. Call before the click. */
export function watchPageCopyHide(page, win) {
  return page.evaluate((id) => {
    window.__pageCopyHiddenAt = null
    const slot = document.querySelector(`.gen-slot[data-win="${id}"]`)
    new MutationObserver((_, observer) => {
      if (slot.dataset.away !== 'true') return
      window.__pageCopyHiddenAt = (performance.timeOrigin + performance.now()) / 1000
      observer.disconnect()
    }).observe(slot, { attributes: true, attributeFilter: ['data-away'] })
  }, win)
}

/** Ms from `clickAt` (epoch seconds) to the hide, or Infinity when it has not come within `deadlineMs`. */
export async function pageCopyHideMs(page, clickAt, deadlineMs) {
  const hidden = await page
    .waitForFunction(() => window.__pageCopyHiddenAt !== null, { timeout: deadlineMs })
    .then(() => true, () => false)
  if (!hidden) return Number.POSITIVE_INFINITY
  return ((await page.evaluate(() => window.__pageCopyHiddenAt)) - clickAt) * 1000
}
