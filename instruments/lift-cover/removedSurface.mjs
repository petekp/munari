// Removed Surface check — whether a lifted Surface removed from React leaves its last
// pixels on an idle canvas that draws on demand.
//
// The law: a Surface whose page root and mesh unmount in one commit must be drawn out of
// the canvas by a frame after the commit. Nothing else asks an idle demand canvas for a
// frame, so if the library does not, the mesh's last pixels stay on screen with no page
// copy left to explain them. State and draw records cannot see this; the screenshot can.
// Two requests guard it, and either one is enough: Surface.Mesh asks for a frame when it
// unmounts, and SurfaceRoot asks when its Surface changes. FAULT=root-removal-unseen drops
// both. Measured on m2 (2026-12-12): with both dropped, a removal 250 ms or more after the
// lift left all 13,653 of the card's pixels and drew no frame; with either one kept, one
// frame drew and none stayed. Dropping the last work claim's final frame as well changed
// nothing, so this removal does not reach it.
//
// Removed Card draws at the canvas centre, away from its page box, so a stale mesh pixel
// cannot be mistaken for the page copy. The check counts the card's magenta pixels
// outside its page box while the card shows in the scene, then inside that same region
// after the removal. A card that never drew there fails, as a check that checked nothing.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// Long enough for the card to lift and land on an idle canvas, as SWITCH_MS is for the pair.
const LIFT_MS = 2500
// A frame asked for by the removal has drawn long before this; a stale image never clears.
const AFTER_REMOVAL_MS = 1500
// Fewer magenta pixels than this outside the page box means the mesh did not draw there.
const MIN_DRAWN_PX = 1000

// Magenta pixels in a screenshot, in device px: outside the page box `slot`, with their
// bounding box, or inside `region` when it is given.
async function magenta(page, slot, region) {
  const url = `data:image/png;base64,${await page.screenshot({ encoding: 'base64' })}`
  return page.evaluate(async (url, slot, region) => {
    const scale = devicePixelRatio
    const image = new Image()
    image.src = url
    await image.decode()
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
    context.drawImage(image, 0, 0)
    const data = context.getImageData(0, 0, image.width, image.height).data
    let count = 0
    let box = null
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        const i = (y * image.width + x) * 4
        if (!(data[i] > 200 && data[i + 1] < 90 && data[i + 2] > 200)) continue
        const inSlot = x >= slot.left * scale && x < slot.right * scale && y >= slot.top * scale && y < slot.bottom * scale
        if (region ? !(x >= region[0] && x <= region[2] && y >= region[1] && y <= region[3]) : inSlot) continue
        count++
        box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y]
      }
    }
    return { count, box }
  }, url, slot, region ?? null)
}

/**
 * Lifts Removed Card, removes it, and judges what the canvas still shows. `expectStale`
 * is set under the fault, where the card's pixels must stay.
 */
export async function checkRemovedSurface({ browser, base, engine, dpr, label, expectStale }) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  try {
    await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: dpr })
    await page.goto(new URL(`/?removed=1${engine === 'snapdom' ? '&capture=snapdom' : ''}`, base).href, { waitUntil: 'load' })
    await sleep(LIFT_MS)
    await page.evaluate(() => window.__rootFixture.removedCard.lift())
    await sleep(LIFT_MS)
    const slot = await page.evaluate(() => document.querySelector('.slot.removed .card').getBoundingClientRect().toJSON())
    const drawn = await magenta(page, slot)
    const framesBefore = await page.evaluate(() => window.__rootFixtureFrames ?? 0)
    await page.evaluate(() => window.__rootFixture.removedCard.remove())
    await sleep(AFTER_REMOVAL_MS)
    const framesAfter = (await page.evaluate(() => window.__rootFixtureFrames ?? 0)) - framesBefore
    const left = drawn.box ? await magenta(page, slot, drawn.box) : { count: 0 }
    const name = `removed-surface ${label}`
    const line = `${name}: Removed Card drew ${drawn.count} px away from its page box; ${left.count} px stayed ${AFTER_REMOVAL_MS} ms after its removal, across ${framesAfter} frames`
    const failures = []
    if (drawn.count < MIN_DRAWN_PX) failures.push(`${name}: Removed Card drew ${drawn.count} px away from its page box, under ${MIN_DRAWN_PX}, so the removal checked nothing`)
    else if (expectStale && left.count === 0) failures.push(`${name}: the fault left no pixels of Removed Card on the canvas, so this check cannot see it`)
    else if (!expectStale && left.count > 0) failures.push(`${name}: ${left.count} px of Removed Card stayed on the canvas ${AFTER_REMOVAL_MS} ms after its page root and mesh were removed`)
    if (errors.length) failures.push(`${name}: the page threw: ${errors.join(' | ')}`)
    return { line, failures }
  } finally {
    await page.close()
  }
}
