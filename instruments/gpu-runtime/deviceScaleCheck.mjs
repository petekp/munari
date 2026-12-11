// Device scale check — a Surface whose resolution is 'auto' cuts its capture
// store at the exact device scale, and cuts it again when the scale changes.
//
// The law: 'auto' asks for the device scale itself on both bindings, and a
// zoom or a move to another display re-asks (decisions.md #44). The fault,
// measured 2026-12-07 in Chrome 159 at a real device scale of 1.25: /gpu
// seeded 'auto' from the tier list, so a 320 × 110.4 px form held a 480 × 166
// store, the 1.5 tier, and its scene copy differed from the page on 2,440
// pixels with native capture. At the exact scale it differed on none.
//
// Emulated device scale snaps page content to CSS pixels, so this check reads
// the store's size, not its pixels. A change of emulated scale updates
// devicePixelRatio but fires neither resize nor the resolution media query
// (Chrome 159, 2026-12-07), so the check sends the resize a zoom sends. It reads native capture only: the store is
// the canvas that holds the live form, and snapDOM keeps no such canvas.
// `captureFidelityCheck.mjs` owns the fixtures this check opens.

import assert from 'node:assert/strict'
import { GPU_FIXTURE, ROOT_FIXTURE, WHOLE_NOTE, enterScene, openFixture, waitForFidelityCanvas } from './captureFidelityCheck.mjs'

// A scale whose tier, 1.5, cuts a different store from the exact scale.
const FRACTIONAL_SCALE = 1.25
const ZOOMED_SCALE = 2

/** The store's texels and its CSS box. The fixture's box is whole CSS px, so clientWidth is exact. */
function readStore(page) {
  return page.evaluate(() => {
    const canvas = document.getElementById('form')?.closest('canvas')
    return canvas ? { store: [canvas.width, canvas.height], box: [canvas.clientWidth, canvas.clientHeight] } : null
  })
}

const exactStore = (box, scale) => box.map((side) => Math.round(side * scale))

/** The store once it is the exact cut for its box at `scale`, or as it stands when the wait ends. */
async function settleStore(page, scale) {
  try {
    await waitForFidelityCanvas(page, `Store cut at ${scale}x`, (scale) => {
      const canvas = document.getElementById('form')?.closest('canvas')
      return canvas?.width === Math.round(canvas.clientWidth * scale) && canvas.height === Math.round(canvas.clientHeight * scale)
    }, [scale])
  } catch {}
  const read = await readStore(page)
  assert.ok(read, 'no capture store holds the form')
  return read
}

async function checkBinding(browser, baseUrl, name, route) {
  const { page, errors } = await openFixture(browser, baseUrl, FRACTIONAL_SCALE, `engine=native&note=${WHOLE_NOTE}`, route)
  try {
    await enterScene(page, true)
    const fractional = await settleStore(page, FRACTIONAL_SCALE)
    assert.deepEqual(fractional.store, exactStore(fractional.box, FRACTIONAL_SCALE), `${name} @${FRACTIONAL_SCALE}x: the store is ${fractional.store}, not the exact cut for a ${fractional.box.join(' × ')} px box`)
    await page.setViewport({ width: 800, height: 600, deviceScaleFactor: ZOOMED_SCALE })
    await page.evaluate(() => window.dispatchEvent(new Event('resize')))
    const zoomed = await settleStore(page, ZOOMED_SCALE)
    assert.deepEqual(zoomed.store, exactStore(zoomed.box, ZOOMED_SCALE), `${name}, scale changed to ${ZOOMED_SCALE}: the store stayed ${zoomed.store}`)
    assert.deepEqual(errors, [], `${name} device scale errors: ${errors.join('; ')}`)
    return { box: fractional.box, atFractional: fractional.store, zoomed: zoomed.store }
  } finally {
    await page.close()
  }
}

export async function checkDeviceScale(browser, baseUrl) {
  return {
    gpu: await checkBinding(browser, baseUrl, '/gpu', GPU_FIXTURE),
    root: await checkBinding(browser, baseUrl, 'root', ROOT_FIXTURE),
  }
}
