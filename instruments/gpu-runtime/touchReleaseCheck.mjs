// Touch release check — a tap on a relay Surface must leave the page beneath
// its canvas tappable, on the /gpu entry and the root entry.
//
// The fault, measured 2026-12-05 in Chrome 159: a touch release over a relay
// Surface left the canvas taking pointer events, because a touch never moves
// off the Surface to disarm it. On /gpu the next two taps on a control beneath
// the canvas reached the canvas, and the control saw no pointerdown and no
// click. On the root entry the control got the click but not the pointerdown.
// The Surface also kept its mirrored hover after the tap moved elsewhere.
// `touchReleaseFixture.tsx` holds the page; `run.mjs` owns the browser.

import assert from 'node:assert/strict'
import path from 'node:path'

const here = import.meta.dirname
const TOUCH_RELEASE_HTML = `<!doctype html><link rel="icon" href="data:,"><body style="margin:0;background:#fff"><div id="root"></div><script type="module" src="/@fs/${path.join(here, 'touchReleaseFixture.tsx')}"></script></body>`

/** Serves the fixture page from the lab's Vite server. */
export const touchReleaseFixturePlugin = {
  name: 'gpu-runtime-touch-release',
  configureServer(srv) {
    srv.middlewares.use('/__touch-release.html', async (req, res, next) => {
      try {
        const html = await srv.transformIndexHtml(req.originalUrl || '/__touch-release.html', TOUCH_RELEASE_HTML)
        res.setHeader('Content-Type', 'text/html')
        res.end(html)
      } catch (err) {
        next(err)
      }
    })
  },
}

const settle = (page, frames) => page.evaluate((count) => new Promise((resolve) => {
  let left = count
  const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
  requestAnimationFrame(step)
}), frames)

const centerOf = (page, selector) => page.$eval(selector, (element) => {
  const rect = element.getBoundingClientRect()
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
})

const read = (page) => page.evaluate(() => ({
  ...window.touchReleaseProof.counts,
  cardHovered: document.getElementById('card')?.closest('[data-hover]') != null,
}))

/**
 * After a tap on the Surface, each tap on the control beneath the canvas
 * reaches the control with its pointerdown and its click, and the Surface's
 * hover moves off it. The first tap on the Surface must reach the card, or
 * the run proves nothing about a release.
 */
export async function checkTouchRelease(browser, baseUrl) {
  const results = {}
  for (const entry of ['gpu', 'root']) {
    const page = await browser.newPage()
    await page.setViewport({ width: 800, height: 600, deviceScaleFactor: 1, hasTouch: true })
    const errors = []
    page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
    })
    try {
      await page.goto(`${baseUrl}/__touch-release.html?entry=${entry}`, { waitUntil: 'load' })
      await page.waitForFunction(() => window.touchReleaseProof?.ready && window.touchReleaseProof.presentations.at(-1) === 'scene', { timeout: 20_000 })
      await settle(page, 30)
      const card = await page.$eval('#place', (element) => {
        const rect = element.getBoundingClientRect()
        return { x: rect.x + 60, y: rect.y + 30 }
      })
      const control = await centerOf(page, '#control')

      await page.touchscreen.tap(card.x, card.y)
      await settle(page, 10)
      const afterSurface = await read(page)
      assert.equal(afterSurface.cardDown, 1, `${entry}: the tap on the Surface did not reach its content`)

      const taps = []
      for (let tap = 1; tap <= 2; tap++) {
        await page.touchscreen.tap(control.x, control.y)
        await settle(page, 5)
        taps.push(await read(page))
      }
      for (const [index, counts] of taps.entries()) {
        const tap = index + 1
        assert.equal(counts.controlDown, tap, `${entry}: tap ${tap} on the control after a Surface tap gave it ${counts.controlDown} pointerdowns`)
        assert.equal(counts.controlClick, tap, `${entry}: tap ${tap} on the control after a Surface tap gave it ${counts.controlClick} clicks`)
        assert.equal(counts.cardHovered, false, `${entry}: the Surface kept its hover after tap ${tap} landed on the control`)
      }
      assert.equal(taps.at(-1).cardDown, 1, `${entry}: a tap on the control reached the Surface`)
      assert.deepEqual(errors, [], `${entry} touch release errors: ${errors.join('; ')}`)
      results[entry] = { afterSurface, taps }
    } finally {
      await page.close()
    }
  }
  return results
}
