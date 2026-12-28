// Control press — a real press on a 3D control that stands on a card, beside the
// card's HTML (decisions.md #78, #131).
//
// The law: the control hears the whole press, by mouse and by finger, and the HTML
// behind it hears none. A finger that drags the control keeps the page still. A
// press on the HTML beside it reaches the HTML alone, and a finger that drags there
// scrolls the page, which shows that the drag could have scrolled it.
//
// The faults (Chrome 159, 2026-12-27): a press on a control reached the HTML behind
// it. With that fixed, the page took a finger's drag on one, and the control never
// heard the end.
//
// The finger is emulated. A physical touch screen is not measured.

const TIMEOUT_MS = 15_000
const EVENT_LIMIT_MS = 5_000
// Enough for a demand renderer to stop asking for frames.
const REST_FRAMES = 10
const DRAG_STEPS = 10
const DRAG_STEP_PX = 6
// Keeps the drag inside the control, which is 80 px tall: R3F sends an object no
// release that comes off it, unless it captured the pointer.
const DRAG_START_PX = 30

const WHOLE_CLICK = ['down', 'up', 'click']

const frames = (page, count) => page.evaluate(async (left) => {
  while (left-- > 0) await new Promise((resolve) => requestAnimationFrame(resolve))
}, count)

/** What the page recorded while `act` ran, once the browser sent one of `ends`. */
async function recordOf(page, ends, act) {
  await page.evaluate(() => { window.__control.heard.length = window.__control.browser.length = 0 })
  await act()
  await page.waitForFunction((types) => types.some((type) => window.__control.browser.includes(type)), { timeout: EVENT_LIMIT_MS }, ends).catch(() => {})
  // The browser scrolls after it cancels the press, so a cancel waits for that.
  await page.waitForFunction(() => !window.__control.browser.includes('pointercancel') || window.scrollY > 0, { timeout: EVENT_LIMIT_MS }).catch(() => {})
  return page.evaluate(() => ({ heard: window.__control.heard, browser: window.__control.browser, scrolled: Math.round(window.scrollY) }))
}

async function dragUp(page, { x, y: middle }) {
  const y = middle + DRAG_START_PX
  await page.touchscreen.touchStart(x, y)
  for (let step = 1; step <= DRAG_STEPS; step++) {
    // fixed-wait: a real finger moves once a frame, and moves sent together are one jump.
    await frames(page, 1)
    await page.touchscreen.touchMove(x, y - step * DRAG_STEP_PX)
  }
  await page.touchscreen.touchEnd()
}

/** Presses the control and the HTML beside it on the page at `url`. */
export async function pressControl(browser, url) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  try {
    await page.setViewport({ width: 800, height: 600, hasTouch: true })
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__control?.presentation === 'scene', { timeout: TIMEOUT_MS })
    // fixed-wait: the listener that keeps the page still comes after the first drawn frames, and nothing reports it.
    await frames(page, REST_FRAMES)
    const { controlAt, buttonAt } = await page.evaluate(() => window.__control)
    return {
      errors,
      mouse: await recordOf(page, ['click'], () => page.mouse.click(controlAt.x, controlAt.y)),
      htmlMouse: await recordOf(page, ['click'], () => page.mouse.click(buttonAt.x, buttonAt.y)),
      // Before the tap, whose place keeps the lifted HTML off the control: this finger lands on that HTML.
      drag: await recordOf(page, ['pointerup', 'pointercancel'], () => dragUp(page, controlAt)),
      finger: await recordOf(page, ['click'], () => page.touchscreen.tap(controlAt.x, controlAt.y)),
      htmlDrag: await recordOf(page, ['pointerup', 'pointercancel'], () => dragUp(page, buttonAt)),
    }
  } finally {
    await page.close()
  }
}

const said = (events) => events.join(', ') || 'nothing'

/** Whether `who` heard exactly `wanted`, and the other side of the card nothing. */
function heardOnly(who, { heard, browser }, wanted) {
  if (!browser.includes('pointerdown')) return 'apparatus: the browser sent no press'
  const other = who === 'control' ? 'html' : 'control'
  const wrong = heard.filter((event) => event.startsWith(other))
  if (wrong.length) return `the ${other === 'html' ? 'HTML behind the control' : 'control beside the HTML'} heard ${said(wrong)}`
  const whole = wanted.map((event) => `${who} ${event}`)
  return said(heard) === said(whole) ? null : `the ${who} heard ${said(heard)}, not ${said(whole)}`
}

/** One failure or null for each case, by its label. */
export function controlPressFailures({ errors, mouse, htmlMouse, finger, drag, htmlDrag }) {
  const canScroll = htmlDrag.scrolled > 0 && htmlDrag.browser.includes('pointercancel')
  return {
    'HTML beside a control': errors.length ? `apparatus: ${errors.join('; ')}`
      : canScroll ? heardOnly('html', htmlMouse, WHOLE_CLICK)
      : `apparatus: a finger's drag on the HTML scrolled the page ${htmlDrag.scrolled} px (browser: ${said(htmlDrag.browser)})`,
    'mouse on a control': heardOnly('control', mouse, WHOLE_CLICK),
    'finger on a control': heardOnly('control', finger, WHOLE_CLICK),
    // The browser cancels the pointer of a finger that scrolls the page.
    'finger drags a control': heardOnly('control', drag, ['down', 'up']),
  }
}
