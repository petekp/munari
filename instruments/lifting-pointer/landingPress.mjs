// Landing press — presses on a Surface in the scene while it lands, on one
// binding (decisions.md #133): one held across the landing it asks for, and
// clicks sent without a pause until it lands.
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function shows(page, side, timeout = TIMEOUT_MS) {
  return page.waitForFunction((want) => window.__landing.presentation === want, { timeout }, side)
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

/** What one held press and a run of steady clicks met across a landing. */
export async function pressAcrossLanding(browser, url) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  try {
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__landing?.ready, { timeout: TIMEOUT_MS })
    const center = await page.evaluate(() => window.__landing.center)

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

/** Why the steady clicks broke the law, or null. */
export function steadyClicksFailure({ steady }) {
  if (!steady) return 'apparatus: the held press never landed, so no steady clicks were sent'
  if (steady.sent < 2) return `apparatus: only ${steady.sent} clicks were sent`
  if (!steady.landed) return `the content never landed in ${STEADY_LIMIT_MS} ms of steady clicks`
  if (steady.clicks !== steady.sent) return `${steady.sent} clicks counted ${steady.clicks} times`
  return null
}
