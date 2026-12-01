// Where the `@petepetrash/munari/gpu` runtime presents a Surface and draws it.
//
// The runtime marks the place a Surface holds on the page with
// `[data-gpu-page-slot]`. The slot hides while the scene presents the content,
// and its box is where the scene draws it. The live content then sits in a
// parked capture subtree under the canvas, away from where it is drawn, so its
// own rect and its `visibility` say nothing about the scene (decisions/lab.md).
// The core binding's `data-munari-source-host` is never set on this runtime.
//
// A missing or renamed marker throws. An instrument that read "no slot" as
// "not presented" would wait out its timeout, or pass on the page's own copy.
//
// Each function is self-contained so `page.evaluate` can serialize it, and a
// page-side script can rebuild it from `.toString()`.

/**
 * Node side. Each page slot's box under `scope`, in device pixels at `scale`: where
 * the scene draws each card.
 */
export async function slotBoxes(page, scale, scope, count) {
  const slots = await page.evaluate(readPageSlots, scope, count)
  if (slots === null) throw new Error('no page slots under ' + scope)
  return slots.map((box) => ({ x: Math.round(box.x * scale), y: Math.round(box.y * scale), width: Math.round(box.width * scale), height: Math.round(box.height * scale) }))
}

/**
 * Page side. The page slots under `scope` and whether the scene presents each.
 *
 * Returns `null` while nothing matches `scope`, so a poll can wait for the page
 * to mount. Once it matches, the slots must number `count` (or, without it, one
 * under each match of `scope`), or the marker is gone and this throws.
 *
 * @param {string} scope Selector of the containers that hold the slots.
 * @param {number} [count] How many slots `scope` holds in all.
 * @returns {{ presenting: boolean, x: number, y: number, width: number, height: number }[] | null}
 */
export function readPageSlots(scope, count) {
  const containers = [...document.querySelectorAll(scope)]
  if (containers.length === 0) return null
  const slots = [...document.querySelectorAll(scope + ' [data-gpu-page-slot]')]
  const expected = count ?? containers.length
  if (slots.length !== expected) {
    throw new Error(`${scope} holds ${slots.length} [data-gpu-page-slot], expected ${expected}`)
  }
  return slots.map((slot) => {
    const box = slot.getBoundingClientRect()
    return {
      presenting: getComputedStyle(slot).visibility === 'hidden',
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    }
  })
}
