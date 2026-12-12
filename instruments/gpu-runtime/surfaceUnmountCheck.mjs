// Surface unmount check — a /gpu Surface the scene draws, unmounted after a
// frame's draw, leaves the scene in the paint that removes it from the page.
//
// The fault, found 2026-12-12 by reading Surface teardown: an update made after
// the canvas drew in a frame, such as one an onFrame callback queues or an
// animation library's rAF commits, changes the page at that frame's paint, while
// the canvas cleared the Surface only on the next frame. For one frame the page
// and the scene disagreed: an element the page shows again beside its scene
// copy, or a scene copy of content the page has removed. `canvasUnmountFixture.tsx`
// holds the page; this module serves it and scores it. `run.mjs` owns the browser.
//
// The check reads the canvas's draw count in the task that unmounts the
// Surface, after the microtasks that task queued: a draw there is submitted
// before the paint that shows the unmount. It does not read the composited
// pixels.

import assert from 'node:assert/strict'
import { waitForCanvasCondition, waitForCanvasFrameAfter } from '../gpuSettle.mjs'

const readStats = (page) => () => page.evaluate(() => window.canvasUnmountProof.stats())

export async function checkSurfaceUnmount(browser, baseUrl, dpr) {
  const results = {}
  for (const engine of ['native', 'snapdom']) {
    const page = await browser.newPage()
    await page.setViewport({ width: 800, height: 600, deviceScaleFactor: dpr })
    const errors = []
    page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
    })
    try {
      await page.goto(`${baseUrl}/__canvas-unmount.html?engine=${engine}`, { waitUntil: 'load' })
      await page.waitForFunction(() => window.canvasUnmountProof?.ready, { timeout: 20_000 })
      await waitForCanvasFrameAfter(
        page,
        readStats(page),
        `Surface unmount (${engine}) lift`,
        () => page.evaluate(() => window.canvasUnmountProof.request(true)),
        () => window.canvasUnmountProof.presentations.at(-1) === 'scene',
      )
      await waitForCanvasCondition(page, readStats(page), `Surface unmount (${engine}) lift work`, () => {
        const s = window.canvasUnmountProof.stats()
        return s.renderCount > 0 && s.workClaims === 0
      })
      const departure = await page.evaluate(() => {
        const departed = window.canvasUnmountProof.removeSurfaceAfterDraw()
        window.dispatchEvent(new Event('resize'))
        return departed
      })
      assert.equal(departure.cardConnected, false, `${engine}: the Surface's content stayed in the document after it unmounted`)
      assert.ok(
        departure.drawsBeforePaint > departure.drawsBefore,
        `${engine}: the canvas did not draw between the Surface's unmount after a frame's draw and the next paint (draws ${departure.drawsBefore} -> ${departure.drawsBeforePaint}), so that paint showed the departed Surface in the scene`,
      )
      assert.deepEqual(errors, [], `${engine} Surface unmount errors: ${errors.join('; ')}`)
      results[engine] = departure
    } finally {
      await page.close()
    }
  }
  return results
}
