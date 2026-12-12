// Device scale check — a Surface whose resolution is 'auto' cuts its capture
// store at the exact device scale, and cuts it again when the scale changes.
//
// The law: 'auto' asks for the device scale itself on both bindings, and a
// zoom or a move to another display re-asks (decisions.md #44). The fault,
// measured 2026-12-07 in Chrome 159 at a real device scale of 1.25: /gpu
// seeded 'auto' from the tier list, so a 320 × 110.4 px form held a 480 × 166
// store, the 1.5 tier, and its scene copy differed from the page on 2,440
// pixels with native capture. At the exact scale it differed on none. Root
// seeded the same way: at 1.25, CaptureContent held a 480 × 167 store for a
// 320 × 111 px form and useElementCapture a 483 × 170 one, and neither moved
// when nothing asked (m2, Chrome 159, 2026-12-12). A Surface's form does not
// show it, focused or not: its page rig and its match-dom mesh both ask for
// the exact scale. A change to 2 does not either, since 2 is itself a tier.
//
// Emulated device scale snaps page content to CSS pixels, so this check reads
// the store's size, not its pixels. A change of emulated scale updates
// devicePixelRatio but fires neither resize nor the resolution media query
// (Chrome 159, 2026-12-07), so the check sends the resize a zoom sends. It reads native capture only: the store is
// the canvas that holds the live form, and snapDOM keeps no such canvas.
// `captureFidelityCheck.mjs` owns the fixtures this check opens.

import assert from 'node:assert/strict'
import { CAPTURE_FIXTURE, GPU_FIXTURE, ROOT_FIXTURE, WHOLE_NOTE, enterScene, openFixture, waitForFidelityCanvas } from './captureFidelityCheck.mjs'

// Scales whose tiers, 1.5 and 2, cut different stores from the exact scale.
const FRACTIONAL_SCALE = 1.25
const ZOOMED_SCALE = 1.75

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

/** The store a capture with no presenter draws into, and its CSS box: the captured box and any margin the copy adds. */
async function settleCaptureStore(page, scale) {
  const read = () => page.evaluate(() => {
    const canvas = document.querySelector('canvas[data-api-capture]')
    return canvas ? { store: [canvas.width, canvas.height], box: [canvas.clientWidth, canvas.clientHeight] } : null
  })
  const deadline = Date.now() + 10_000
  let last = await read()
  while (Date.now() < deadline && !(last && last.store.join() === exactStore(last.box, scale).join())) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    last = await read()
  }
  assert.ok(last, 'no capture store was made')
  return last
}

async function checkCapture(browser, baseUrl, kind) {
  const name = `${kind} capture`
  const { page, errors } = await openFixture(browser, baseUrl, FRACTIONAL_SCALE, `kind=${kind}&note=${WHOLE_NOTE}`, CAPTURE_FIXTURE, { focus: false })
  try {
    const fractional = await settleCaptureStore(page, FRACTIONAL_SCALE)
    assert.deepEqual(fractional.store, exactStore(fractional.box, FRACTIONAL_SCALE), `${name} @${FRACTIONAL_SCALE}x: the store is ${fractional.store}, not the exact cut for a ${fractional.box.join(' × ')} px box`)
    await page.setViewport({ width: 800, height: 600, deviceScaleFactor: ZOOMED_SCALE })
    await page.evaluate(() => window.dispatchEvent(new Event('resize')))
    const zoomed = await settleCaptureStore(page, ZOOMED_SCALE)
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
    captureContent: await checkCapture(browser, baseUrl, 'content'),
    elementCapture: await checkCapture(browser, baseUrl, 'element'),
  }
}
