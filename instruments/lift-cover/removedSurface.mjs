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

// Each takes the Surface out of the scene after a draw. `moved` points Removed Card at a
// canvas id no canvas has, so its page must show again before the paint too.
// `unpresented` unmounts Removed Card's mesh alone, so no presenter draws the lifted
// Surface and its page must show again before the paint.
const AFTER_DRAW_SUBJECTS = {
  card: { query: 'removed=1', handle: 'removedCard', lifts: true, act: 'removeAfterDraw', pageShows: false },
  frame: { query: 'frame=1', handle: 'removedFrame', lifts: false, act: 'removeAfterDraw', pageShows: false },
  moved: { query: 'removed=1', handle: 'removedCard', lifts: true, act: 'moveAfterDraw', pageShows: true },
  unpresented: { query: 'removed=1', handle: 'removedCard', lifts: true, act: 'unpresentAfterDraw', pageShows: true },
}

function afterDrawFailures(name, { draws, nextFrameBegan, pageShown }, { pageShows, expectStale, expectHeld }) {
  const failures = []
  if (pageShows && expectHeld && pageShown) failures.push(`${name}: under the fault the page showed after the change, so this check cannot see the fault`)
  else if (pageShows && !expectHeld && !pageShown) failures.push(`${name}: the page stayed held after the change, so the paint after it shows the card nowhere`)
  if (nextFrameBegan) failures.push(`${name}: the next frame began before the count was read, so the removal checked nothing`)
  else if (expectStale && draws > 0) failures.push(`${name}: under the fault the scene drew ${draws} times before the next frame, so this check cannot see the fault`)
  else if (!expectStale && draws === 0) failures.push(`${name}: the scene did not draw between a change after its draw and the next frame, so the paint between still showed the mesh the change took out of the scene`)
  return failures
}

/**
 * Lifts Removed Card, or mounts Removed Frame, and takes it out of the scene in a
 * microtask after a frame's draw. The canvas must draw before the next frame begins;
 * under `expectStale`, it must not. A subject whose page must show again must show it
 * by then; under `expectHeld`, the page must still be held.
 */
export async function checkRemovedAfterDraw({ browser, base, engine, dpr, label, expectStale, expectHeld = false, subject = 'card' }) {
  const { query, handle, lifts, act, pageShows } = AFTER_DRAW_SUBJECTS[subject]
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
    const held = !lifts || await page.waitForFunction(() => document.querySelector('.slot.removed [data-munari-held]') !== null, { timeout: SETTLE_DEADLINE_MS }).then(() => true, () => false)
    if (!held) return { line: `${name}: Removed Card never left the page`, failures: [`${name}: Removed Card's page never stopped showing after its lift, so the change checked nothing`] }
    if (!await settle(page)) return { line: `${name}: the canvas never went idle`, failures: [`${name}: the canvas never went idle`] }
    await page.evaluate((handle, act) => window.__rootFixture[handle][act](), handle, act)
    const { draws, nextFrameBegan, pageShown } = await (await page.waitForFunction(() => window.__removedAfterDraw, { timeout: SETTLE_DEADLINE_MS })).jsonValue()
    const line = `${name}: changed after a draw, the scene drew ${draws} times before the next frame${pageShows ? `, page ${pageShown ? 'shown' : 'held'}` : ''}`
    failures.push(...afterDrawFailures(name, { draws, nextFrameBegan, pageShown }, { pageShows, expectStale, expectHeld }))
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

/**
 * Lifts Split Card and Removed Card, then after a draw unmounts Removed Card's mesh and
 * Split Card's right mesh in one slow commit. Removed Card's removal draws the canvas
 * with Split Card's left part still lifted, and only then does Split Card return to the
 * page. Before the next task the canvas must draw again outside a frame, or the next
 * paint shows the
 * left part twice: on the canvas and on the page. Under the undrawn fault it must not
 * draw; under a fault that keeps the hold, the page must stay held.
 */
export async function checkSplitReturn({ browser, base, engine, dpr, label, expectUndrawn, expectHeld }) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const name = `split-return ${label}`
  const failures = []
  try {
    await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: dpr })
    await page.goto(new URL(`/?removed=1&split=1${engine === 'snapdom' ? '&capture=snapdom' : ''}`, base).href, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__rootFixture?.splitRemoval, { timeout: SETTLE_DEADLINE_MS })
    await page.evaluate(() => { window.__rootFixture.lift(true); window.__rootFixture.removedCard.lift() })
    const held = await page.waitForFunction(() => document.querySelector('.slot.split [data-munari-held]') !== null && document.querySelector('.slot.removed [data-munari-held]') !== null, { timeout: SETTLE_DEADLINE_MS }).then(() => true, () => false)
    if (!held) return { line: `${name}: Split Card or Removed Card never left the page`, failures: [`${name}: Split Card or Removed Card never left the page after its lift, so the removal checked nothing`] }
    if (!await settle(page)) return { line: `${name}: the canvas never went idle`, failures: [`${name}: the canvas never went idle`] }
    await page.evaluate(() => window.__rootFixture.splitRemoval.afterDraw())
    const { pageShown, drewAfterReturn } = await (await page.waitForFunction(() => window.__splitRemoval, { timeout: SETTLE_DEADLINE_MS })).jsonValue()
    const line = `${name}: Split Card's page ${pageShown ? 'showed' : 'was held'} and the canvas ${drewAfterReturn ? 'drew' : 'did not draw'} outside a frame after its return`
    if (expectHeld) { if (pageShown) failures.push(`${name}: under the fault Split Card's page showed, so this check cannot see the fault`) }
    else if (!pageShown) failures.push(`${name}: Split Card's page was still held after its right mesh left, so the removal checked nothing`)
    else if (expectUndrawn && drewAfterReturn) failures.push(`${name}: under the fault the canvas drew after Split Card's return, so this check cannot see the fault`)
    else if (!expectUndrawn && !drewAfterReturn) failures.push(`${name}: the canvas did not draw after Split Card returned to the page, so the next paint shows its left part on both`)
    if (errors.length) failures.push(`${name}: the page threw: ${errors.join(' | ')}`)
    return { line, failures }
  } finally {
    await page.close()
  }
}

/**
 * Lifts Gone Card and unmounts its canvas alone, in a slow commit of React's default
 * priority. As the commit's task ends, the canvas must be gone and the page must show
 * the card again, or the next paint shows neither. Under the fault the page must still
 * be held then.
 */
export async function checkCanvasRemoved({ browser, base, engine, dpr, label, expectHeld }) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  const name = `removed-canvas ${label}`
  const failures = []
  try {
    await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: dpr })
    await page.goto(new URL(`/?gone=1${engine === 'snapdom' ? '&capture=snapdom' : ''}`, base).href, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__rootFixture?.goneCard, { timeout: SETTLE_DEADLINE_MS })
    await page.evaluate(() => window.__rootFixture.goneCard.lift())
    const held = await page.waitForFunction(() => document.querySelector('.slot.gone [data-munari-held]') !== null, { timeout: SETTLE_DEADLINE_MS }).then(() => true, () => false)
    if (!held) return { line: `${name}: Gone Card never left the page`, failures: [`${name}: Gone Card's page never stopped showing after its lift, so the removal checked nothing`] }
    await page.evaluate(() => window.__rootFixture.goneCard.removeCanvas())
    const { canvasConnected, pageShown } = await (await page.waitForFunction(() => window.__goneCanvas, { timeout: SETTLE_DEADLINE_MS })).jsonValue()
    const line = `${name}: as the commit that removed the canvas ended, the canvas was ${canvasConnected ? 'still in the document' : 'gone'} and the page ${pageShown ? 'showed' : 'was held'}`
    if (canvasConnected) failures.push(`${name}: the canvas was still in the document as its removal's commit ended, so the removal checked nothing`)
    else if (expectHeld && pageShown) failures.push(`${name}: under the fault the page showed as the commit ended, so this check cannot see the fault`)
    else if (!expectHeld && !pageShown) failures.push(`${name}: the page still held Gone Card as the commit that removed its canvas ended, so the next paint can show it nowhere`)
    if (errors.length) failures.push(`${name}: the page threw: ${errors.join(' | ')}`)
    return { line, failures }
  } finally {
    await page.close()
  }
}
