// Removed Surface check — whether a lifted Surface removed from React leaves its last
// pixels on a canvas that draws on demand.
//
// The law: a Surface whose page root and mesh unmount in one commit must be drawn out of
// the canvas by a frame after the commit. Nothing else asks an idle demand canvas for a
// frame, so if the library does not, the mesh's last pixels stay on screen with no page
// copy left to explain them. State and draw records cannot see this; the screenshot can.
//
// Two requests guard it: Surface.Mesh draws a frame when it unmounts, and SurfaceRoot
// asks for one when its Surface's work changes. Either alone clears the card, whichever of
// the page root and the canvas comes first in the tree. With both removed, all 13,653 px of
// the card stayed and no frame drew (m2, 2026-12-12).
//
// A removal after a frame's draw must also be drawn out before the paint that shows the
// page without the card (decisions.md #126). A frame asked for then draws at the next
// animation frame, a paint too late: recorded, the card showed for one frame over the
// page without it, 3 of 3 times on each engine (m2, 2026-12-12). The recorder that saw
// it needs chrome-headless-shell on Linux, so checkRemovedAfterDraw counts the scene's
// draws between such a removal and the next frame instead of judging pixels. The last work claim's own frame
// request never decided the outcome: on an idle canvas no claim is held, and while one is
// held the canvas is already drawing. A removal in the same commit as a switch from
// 'always' to 'demand' draws a frame of its own, so no fault of these three shows there.
//
// Removed Frame, a FrameSurface, takes the same draw when it unmounts: its caller may
// show the page content it stood for in the same commit, so checkRemovedAfterDraw
// removes it after a draw as well.
//
// Removed Card draws at the canvas centre, away from its page box, so a stale mesh pixel
// cannot be mistaken for the page copy. Before the removal the canvas must have drawn
// nothing for QUIET_MS, or a frame already on its way would clear the card and the check
// would check nothing. Under the fault the card must keep nearly all its pixels with no
// frame drawn after the removal; otherwise none may stay.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// The canvas counts as idle once it has drawn no frame for this long.
const QUIET_MS = 400
// How long the canvas may take to settle after the page loads or the card lifts.
const SETTLE_DEADLINE_MS = 10_000
// A frame asked for by the removal has drawn long before this; a stale image never clears.
const AFTER_REMOVAL_MS = 1500
// Fewer magenta CSS px than this outside the page box means the mesh did not draw there.
const MIN_DRAWN_CSS_PX = 1000
// Under the fault, the share of the drawn pixels that must stay.
const STALE_SHARE = 0.9

// Waits until the canvas has drawn no frame for QUIET_MS; false past the deadline.
async function settle(page) {
  const start = Date.now()
  let frames = await page.evaluate(() => window.__rootFixtureFrames ?? 0)
  let quietSince = Date.now()
  while (Date.now() - start < SETTLE_DEADLINE_MS) {
    await sleep(100)
    const now = await page.evaluate(() => window.__rootFixtureFrames ?? 0)
    if (now !== frames) { frames = now; quietSince = Date.now() }
    else if (Date.now() - quietSince >= QUIET_MS) return true
  }
  return false
}

// Magenta pixels in a screenshot of `page`, decoded on `scratch` so the page under test
// does no work: outside the page box `slot` (CSS px) with their bounding box, or inside
// `region` (device px) when given. Counts are device px.
async function magenta(page, scratch, slot, region) {
  const url = `data:image/png;base64,${await page.screenshot({ encoding: 'base64' })}`
  const cssWidth = await page.evaluate(() => innerWidth)
  return scratch.evaluate(async (url, slot, region, cssWidth) => {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = image.width / cssWidth
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
    context.drawImage(image, 0, 0)
    const data = context.getImageData(0, 0, image.width, image.height).data
    let count = 0
    let box = null
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        const i = (y * image.width + x) * 4
        if (!(data[i] > 200 && data[i + 1] < 90 && data[i + 2] > 200)) continue
        const counted = region
          ? x >= region[0] && x <= region[2] && y >= region[1] && y <= region[3]
          : !(x >= slot.left * scale && x < slot.right * scale && y >= slot.top * scale && y < slot.bottom * scale)
        if (!counted) continue
        count++
        box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y]
      }
    }
    return { count, box, scale }
  }, url, slot, region ?? null, cssWidth)
}

const AFTER_DRAW_SUBJECTS = {
  card: { query: 'removed=1', handle: 'removedCard', lifts: true },
  frame: { query: 'frame=1', handle: 'removedFrame', lifts: false },
}

/**
 * Lifts Removed Card, or mounts Removed Frame, and removes it in a microtask after a
 * frame's draw. The canvas must draw before the next frame begins; under the fault, it
 * must not.
 */
export async function checkRemovedAfterDraw({ browser, base, engine, dpr, label, expectStale, subject = 'card' }) {
  const { query, handle, lifts } = AFTER_DRAW_SUBJECTS[subject]
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const name = `removed-${subject}-after-draw ${label}`
  const failures = []
  try {
    await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: dpr })
    await page.goto(new URL(`/?${query}${engine === 'snapdom' ? '&capture=snapdom' : ''}`, base).href, { waitUntil: 'load' })
    await page.waitForFunction((handle) => window.__rootFixture?.[handle], { timeout: SETTLE_DEADLINE_MS }, handle)
    if (lifts) await page.evaluate((handle) => window.__rootFixture[handle].lift(), handle)
    if (!await settle(page)) return { line: `${name}: the canvas never went idle`, failures: [`${name}: the canvas never went idle`] }
    await page.evaluate((handle) => window.__rootFixture[handle].removeAfterDraw(), handle)
    const { draws, nextFrameBegan } = await (await page.waitForFunction(() => window.__removedAfterDraw, { timeout: SETTLE_DEADLINE_MS })).jsonValue()
    const line = `${name}: removed after a draw, the scene drew ${draws} times before the next frame`
    if (nextFrameBegan) failures.push(`${name}: the next frame began before the count was read, so the removal checked nothing`)
    else if (expectStale && draws > 0) failures.push(`${name}: under the fault the scene drew ${draws} times before the next frame, so this check cannot see the fault`)
    else if (!expectStale && draws === 0) failures.push(`${name}: the scene did not draw between a removal after its draw and the next frame, so the paint between showed the removed mesh over a page without it`)
    if (errors.length) failures.push(`${name}: the page threw: ${errors.join(' | ')}`)
    return { line, failures }
  } finally {
    await page.close()
  }
}

/**
 * Lifts Removed Card, removes its page root and mesh, and judges what the canvas still
 * shows. `expectStale` is set under the fault, where the card's pixels must stay.
 */
export async function checkRemovedSurface({ browser, base, engine, dpr, label, expectStale }) {
  // The page under test opens last and stays in front: a background tab draws no frames.
  const scratch = await browser.newPage()
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const name = `removed-surface ${label}`
  const failures = []
  try {
    await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: dpr })
    await page.goto(new URL(`/?removed=1${engine === 'snapdom' ? '&capture=snapdom' : ''}`, base).href, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__rootFixture?.removedCard, { timeout: SETTLE_DEADLINE_MS })
    if (!await settle(page)) return { line: `${name}: the canvas never went idle after load`, failures: [`${name}: the canvas never went idle after load`] }
    const slot = await page.evaluate(() => document.querySelector('.slot.removed .card').getBoundingClientRect().toJSON())
    const early = await magenta(page, scratch, slot)
    if (early.count > 0) failures.push(`${name}: ${early.count} px of Removed Card showed away from its page box before it lifted`)
    await page.evaluate(() => window.__rootFixture.removedCard.lift())
    await sleep(QUIET_MS)
    const idle = await settle(page)
    const drawn = await magenta(page, scratch, slot)
    const minDrawn = MIN_DRAWN_CSS_PX * drawn.scale * drawn.scale
    const framesBefore = await page.evaluate(() => window.__rootFixtureFrames ?? 0)
    await page.evaluate(() => window.__rootFixture.removedCard.remove())
    await sleep(AFTER_REMOVAL_MS)
    const after = await page.evaluate(() => ({ frames: window.__rootFixtureFrames ?? 0, mounted: Boolean(document.querySelector('.slot.removed')) }))
    const framesAfter = after.frames - framesBefore
    const left = drawn.box ? await magenta(page, scratch, slot, drawn.box) : { count: 0 }
    const line = `${name}: Removed Card drew ${drawn.count} px away from its page box; ${left.count} px stayed ${AFTER_REMOVAL_MS} ms after its removal, across ${framesAfter} frames`
    if (!idle) failures.push(`${name}: the canvas was still drawing when Removed Card was removed, so the removal checked nothing`)
    else if (drawn.count < minDrawn) failures.push(`${name}: Removed Card drew ${drawn.count} px away from its page box, under ${minDrawn}, so the removal checked nothing`)
    else if (after.mounted) failures.push(`${name}: Removed Card's page root was still mounted after its removal`)
    else if (expectStale && (left.count < STALE_SHARE * drawn.count || framesAfter > 0)) failures.push(`${name}: under the fault ${left.count} of ${drawn.count} px stayed across ${framesAfter} frames, so this check cannot see the fault`)
    else if (!expectStale && left.count > 0) failures.push(`${name}: ${left.count} px of Removed Card stayed on the canvas ${AFTER_REMOVAL_MS} ms after its page root and mesh were removed`)
    if (errors.length) failures.push(`${name}: the page threw: ${errors.join(' | ')}`)
    return { line, failures }
  } finally {
    await scratch.close()
    await page.close()
  }
}
