// Landing press — presses on a Surface in the scene while it lands, on one
// binding (decisions.md #133): one held across the landing it asks for, one sent
// before the frame after the landing, and clicks sent without a pause until it lands.
//
// The law: every click counts once, the scene keeps the content while a press
// is down, and the landing finishes once the click has come. An unpressed
// landing is timed first and the press is held for at least three times as
// long, so the landing was due during the press on any runner.
//
// Zero-delay timers run LATE_TIMER_MS late during the steady clicks. Chrome runs
// input ahead of timers, so clicks 1 ms apart hold timers back on the M2, and a
// slow runner cannot click that fast. A landing that waits for a timer after
// each click would then never finish, on either.
//
// The page runs its frames by hand for the press after the landing, because on
// its own only 15 of 29,252 steady clicks on the stress page were lost there.
//
// The faults, 2026-12-21: 58 of 58 held presses lost their click, on both
// bindings and both capture engines. The first fix waited for a timer after
// each release, and under steady clicks four cards never landed in 15 s (M2,
// Chrome 159).

const MIN_HOLD_MS = 300
const TIMEOUT_MS = 15_000
// Longer than the time between two clicks on any runner, so every timer is
// overtaken by the next click.
const LATE_TIMER_MS = 1_000
const STEADY_LIMIT_MS = 5_000
// Enough for a demand renderer to stop asking for frames. The landing wakes it
// after the canvas's own check has asked for its frame, so the check runs first.
const REST_FRAMES = 10
// Moves the mouse once more after the canvas starts taking it, so Chrome sends
// the canvas its pointerover then. A resting mouse may get none until the page
// changes: 34 of 968 pages on the hosted runner got it only after the landing
// (2026-12-22). The canvas checks again on that event and clears itself, so 8 of
// 1,103 faulted clicks counted (2026-12-21).
const NUDGE_PX = 1
const HOVER_LIMIT_MS = 5_000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function shows(page, side, timeout = TIMEOUT_MS) {
  return page.waitForFunction((want) => window.__landing.presentation === want, { timeout }, side)
}

async function openLanding(browser, url) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(url, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__landing?.ready, { timeout: TIMEOUT_MS })
  return { page, errors, center: await page.evaluate(() => window.__landing.center) }
}

/** Puts the Surface in the scene and the mouse over its button, once the scene hears the pointer there. */
async function lift(page, { x, y }) {
  await page.mouse.move(5, 5)
  await page.evaluate(() => window.__landing.show(true))
  await shows(page, 'scene')
  await page.mouse.move(x, y)
  await page.waitForFunction((px, py) => document.elementFromPoint(px, py)?.closest('canvas, button') != null, { timeout: TIMEOUT_MS }, x, y)
  await page.evaluate(() => window.__landing.reset())
}

/** Clicks without a pause until the Surface lands or the limit passes. */
async function clickThroughLanding(page, { x, y }) {
  await lift(page, { x, y })
  await page.evaluate((late) => window.__landing.delayTimers(late), LATE_TIMER_MS)
  let sent = 0
  let over = false
  const clicker = (async () => {
    while (!over) {
      await page.mouse.click(x, y)
      sent++
    }
  })()
  await page.evaluate(() => window.__landing.land())
  const landed = await shows(page, 'page', STEADY_LIMIT_MS).then(() => true, () => false)
  over = true
  await clicker
  return page.evaluate((record) => {
    const { clicks, requestedAt, landedAt } = window.__landing
    return { ...record, clicks, landedMs: record.landed ? landedAt - requestedAt : null }
  }, { sent, landed })
}

/**
 * One click sent after the frame that lands the Surface and before the next
 * frame, with the mouse at rest over the button since before the landing.
 */
export async function clickBeforeNextFrame(browser, url) {
  const { page, errors, center: { x, y } } = await openLanding(browser, url)
  try {
    await lift(page, { x, y })
    const canvasTookMouse = await page.evaluate((px, py) => document.elementFromPoint(px, py)?.tagName === 'CANVAS', x, y)
    await page.mouse.move(x + NUDGE_PX, y)
    const canvasGotHover = await page.waitForFunction((px, py) => window.__landing.canvasGotHover(px, py), { timeout: HOVER_LIMIT_MS }, x, y).then(() => true, () => false)
    await page.evaluate(async (restFrames) => {
      const landing = window.__landing
      await landing.holdFrames()
      for (let frame = 0; frame < restFrames; frame++) landing.stepFrame()
      landing.land()
    }, REST_FRAMES)
    const giveUpAt = performance.now() + TIMEOUT_MS
    let shown = null
    while (shown !== 'page' && performance.now() < giveUpAt) shown = await page.evaluate(() => window.__landing.stepFrame())
    // `mouse.click` would move the mouse first, and any move makes the canvas check again.
    await page.mouse.down()
    await page.mouse.up()
    const seen = await page.evaluate(() => {
      const { clicks, landedFrame, downFrame, presentation } = window.__landing
      return { clicks, landed: presentation === 'page', framesBetween: downFrame - landedFrame }
    })
    return { canvasTookMouse, canvasGotHover, ...seen, errors }
  } finally {
    await page.close()
  }
}

/** What one held press and a run of steady clicks met across a landing. */
export async function pressAcrossLanding(browser, url) {
  const { page, errors, center } = await openLanding(browser, url)
  try {
    await lift(page, center)
    await page.evaluate(() => window.__landing.land())
    await shows(page, 'page')
    const unpressedMs = await page.evaluate(() => window.__landing.landedAt - window.__landing.requestedAt)

    await lift(page, center)
    await page.mouse.click(center.x, center.y)
    const sceneClicks = await page.evaluate(() => window.__landing.clicks)

    await page.evaluate(() => { window.__landing.reset(); window.__landing.landOnPress = true })
    await page.mouse.down()
    // fixed-wait: the press has to outlast the landing it asked for
    await sleep(Math.max(MIN_HOLD_MS, unpressedMs * 3))
    await page.mouse.up()
    const landed = await shows(page, 'page').then(() => true, () => false)
    const press = await page.evaluate(() => {
      const { clicks, requestedAt, landedAt, downAt, upAt } = window.__landing
      return { clicks, requested: requestedAt >= downAt && downAt > 0, landedAfterUpMs: landedAt - upAt, heldMs: upAt - downAt }
    })
    const steady = landed ? await clickThroughLanding(page, center) : null
    return { unpressedMs, sceneClicks, landed, ...press, steady, errors }
  } finally {
    await page.close()
  }
}

/** Why the held press broke the law, or null. */
export function landingPressFailure(seen) {
  if (seen.errors.length) return `page errors: ${seen.errors.join('; ')}`
  if (seen.sceneClicks !== 1) return `apparatus: a click in the scene counted ${seen.sceneClicks} times`
  if (!seen.requested) return 'apparatus: the press never asked for the page'
  if (seen.heldMs <= seen.unpressedMs) return `apparatus: the press lasted ${Math.round(seen.heldMs)} ms, less than an unpressed landing`
  if (!seen.landed) return 'the landing never finished after the release'
  if (seen.landedAfterUpMs < 0) return `the content landed while the press was down, and its click counted ${seen.clicks} times`
  if (seen.clicks !== 1) return `the click counted ${seen.clicks} times`
  return null
}

/** Why the click before the next frame broke the law, or null. */
export function clickBeforeNextFrameFailure(seen) {
  if (seen.errors.length) return `page errors: ${seen.errors.join('; ')}`
  if (!seen.canvasTookMouse) return 'apparatus: the canvas did not take the mouse before the landing'
  if (!seen.canvasGotHover) return `apparatus: the canvas never got its pointerover in ${HOVER_LIMIT_MS} ms`
  if (!seen.landed) return 'apparatus: the Surface never landed while frames were stepped'
  if (seen.framesBetween !== 0) return `apparatus: ${seen.framesBetween} frames ran between the landing and the press`
  if (seen.clicks !== 1) return `the click after the landing counted ${seen.clicks} times`
  return null
}

/** Why the steady clicks broke the law, or null. */
export function steadyClicksFailure({ steady }) {
  if (!steady) return 'apparatus: the held press never landed, so no steady clicks were sent'
  if (steady.sent < 2) return `apparatus: only ${steady.sent} clicks were sent`
  if (!steady.landed) return `the content never landed in ${STEADY_LIMIT_MS} ms of steady clicks`
  if (steady.clicks !== steady.sent) return `${steady.sent} clicks counted ${steady.clicks} times`
  return null
}
