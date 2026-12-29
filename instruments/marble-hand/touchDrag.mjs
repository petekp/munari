// The marble-hand touch check — a one-finger drag on a tablet-sized page,
// for the gate.
import { afterRootFrame, installCanvasDrawClock } from '../canvasDraw.mjs'
import { readHand } from './handPose.mjs'
import { installShaderProbes } from './shaderProbes.mjs'

function requireThat(condition, message) {
  if (!condition) throw new Error(message)
}

// A tablet drags the hand with one finger. The browser claims a one-finger
// drag for panning unless the sheet says otherwise, and cancels the pointer
// a few pixels in: on 2026-12-15 the tip stopped at the touch-down point
// while the finger went on. Pinch zoom must stay the browser's.
export async function verifyTouchDrag(browser, port) {
  const page = await browser.newPage()
  try {
    await page.evaluateOnNewDocument(installShaderProbes)
    await page.evaluateOnNewDocument(installCanvasDrawClock)
    await page.setViewport({ width: 820, height: 1180, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
    await page.goto(`http://127.0.0.1:${port}/?scene=marble-hand&framed`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.mh-app[data-live]', { timeout: 30_000 })
    await page.waitForFunction(() => Boolean(window.__r3f?.scene.getObjectByName('marble-hand-sculpture')),
      { timeout: 30_000 })
    const touchAction = await page.$eval('.mh-app > .mh-sheet', (sheet) => getComputedStyle(sheet).touchAction)
    requireThat(touchAction === 'pinch-zoom', `touch: the sheet's touch-action is ${touchAction}, not pinch-zoom`)
    const session = await page.createCDPSession()
    const touch = (type, point) => session.send('Input.dispatchTouchEvent',
      { type, touchPoints: point ? [{ x: point.x, y: point.y }] : [] })
    const start = { x: 120, y: 420 }
    let end = start
    await touch('touchStart', start)
    for (let step = 1; step <= 20; step++) {
      end = { x: start.x + step * 8, y: start.y + step * 6 }
      await touch('touchMove', end)
      await afterRootFrame(page)
    }
    await afterRootFrame(page)
    const dragged = await readHand(page)
    await touch('touchEnd', null)
    requireThat(dragged, 'touch: no loaded hand to drag')
    const error = Math.hypot(dragged.tip.x - end.x, dragged.tip.y - end.y)
    requireThat(error <= 1, `touch: the tip stopped ${error.toFixed(1)}px from the finger at ${JSON.stringify(dragged.tip)}`)
    requireThat(!dragged.pointerAttribute, 'touch: a finger hid the system cursor')
    return { error }
  } finally {
    await page.close()
  }
}
