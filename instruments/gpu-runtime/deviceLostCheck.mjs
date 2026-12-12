// Device-loss check for `gate:gpu` — gpu-studio's flight card recovers from a
// first `device.lost` with a new canvas, keeping the note typed into it, and
// falls back to the page for good on a second loss, where the note stays editable.

import assert from 'node:assert/strict'
import { waitForFrameAfter, waitForStudio } from './helpers.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function checkDeviceLostRecovery({ page, errors }) {
  try {
    await waitForStudio(page, 'Device loss card in the scene', () => window.__gpuStudio?.presentation() === 'scene')
    await page.evaluate(() => {
      const input = document.querySelector('[data-testid="flight-note"]')
      if (input instanceof HTMLInputElement) {
        input.focus()
        input.value = ''
      }
    })
    await page.focus('[data-testid="flight-note"]')
    await page.keyboard.type('Device loss kept')
    await sleep(100)

    await page.evaluate(() => {
      window.__canvasesBeforeLoss = [...document.querySelectorAll('canvas')]
    })
    await waitForFrameAfter(
      page,
      'Device recovery',
      async () => assert.equal(await page.evaluate(() => window.__gpuStudio?.simulateLoss()), true),
      () => {
        const cur = [...document.querySelectorAll('canvas')]
        const prev = window.__canvasesBeforeLoss ?? []
        const canvasReplaced =
          cur.length === prev.length && cur.some((el, i) => el !== prev[i])
        return canvasReplaced && window.__gpuStudio?.stats().workClaims === 0 && window.__gpuStudio?.presentation() === 'scene'
      },
    )
    const noteAfterFirst = await page.$eval('[data-testid="flight-note"]', (el) => el.value)
    assert.equal(noteAfterFirst, 'Device loss kept', 'Note lost after first device recovery')

    assert.equal(await page.evaluate(() => window.__gpuStudio?.simulateLoss()), true)
    await page.waitForFunction(() => window.__gpuStudio?.presentation() === 'page', { timeout: 10_000 })
    await sleep(450)
    const presAfterSecond = await page.evaluate(() => window.__gpuStudio?.presentation())
    assert.equal(presAfterSecond, 'page', `Expected permanent page fallback, got ${presAfterSecond}`)

    await page.click('[data-testid="flight-note"]')
    await page.keyboard.type(' + editable')
    const finalNote = await page.$eval('[data-testid="flight-note"]', (el) => el.value)
    assert.equal(finalNote, 'Device loss kept + editable')
    assert.deepEqual(errors, [], `Device recovery errors: ${errors.join('; ')}`)
    return { noteAfterFirst, presAfterSecond, finalNote }
  } finally {
    await page.close()
  }
}
