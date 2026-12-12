// Scaled ancestor check — a Surface lifted into a canvas whose ancestor is
// scaled by `transform: scale()` draws where its page copy was.
//
// The law: the canvas covers its host's box on screen, scaled or not, and the
// scene maps a Surface's client rect onto it. A canvas sized from its host's
// client rect is inside the same scale, so it takes it twice unless it
// counters it. Root counters it (`counterSurfaceCanvasScale`); /gpu sized
// its canvas from the scaled rect and drew the form under `scale(0.75)` at
// about 56 % of its box (C-3, 2026-12-12).
//
// Pixels: the screenshot's non-white bounding box against the page slot's
// client rect, in device px, with the canvas hidden once to prove the page
// paints none of it. Input: a click on the field's client rect focuses it.
// Density: each binding's store holds one texel per device pixel the form
// covers, DPR × the ancestor's scale; /gpu read from the device scale alone
// held 1.33 texels per covered device pixel (review C-6, 2026-12-12).
// Scroll: a /gpu page taller or wider than the window turns the canvas's
// scroll window on, and each axis's translation is divided by the ancestor's
// scale on that axis (review C-8, 2026-12-12).

import assert from 'node:assert/strict'
import { GPU_FIXTURE, ROOT_FIXTURE, WHOLE_NOTE, enterScene, openFixture } from './captureFidelityCheck.mjs'

const ANCESTOR_SCALE = 0.75
const DPR = 2
// A box edge resampled at 0.75 can spread a device pixel either way.
const EDGE_SLACK = 1.5

/** The device-px bounding box of every pixel darker than near-white, or null. */
async function inkBox(page) {
  const shot = await page.screenshot({ encoding: 'base64' })
  return page.evaluate(async (b64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${b64}`
    await image.decode()
    const canvas = new OffscreenCanvas(image.width, image.height)
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    const { data, width, height } = context.getImageData(0, 0, image.width, image.height)
    let left = width, top = height, right = -1, bottom = -1
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
    return right < 0 ? null : { left, top, right: right + 1, bottom: bottom + 1 }
  }, shot)
}

// The canvas fills the 500 vh (or 500 vw) ancestor, so its scroll window is
// on along that axis. Its 320 px overscan keeps the window at the page's edge
// until the scroll passes 320 px; an 800 px scroll moves it 480 px, and the
// form sits 100 px inside the window once the page has scrolled.
const SCROLL_PX = 800
const SCROLLED_OFFSET = Math.round((SCROLL_PX + 100) / ANCESTOR_SCALE - 40)
const SCROLLED_DOWN = { query: `&ancestorHeight=500&top=${SCROLLED_OFFSET}`, axis: 'y', scrollPx: SCROLL_PX }
const SCROLLED_RIGHT = { query: `&ancestorWidth=500&left=${SCROLLED_OFFSET}`, axis: 'x', scrollPx: SCROLL_PX }
// The canvas's inline transform, translate3d(x, y, 0), with a non-zero whole part on the scrolled axis.
const MOVED_ON_AXIS = { x: /translate3d\(\s*[1-9]/, y: /translate3d\([^,]+,\s*[1-9]/ }

const frames = (page, count) => page.evaluate((n) => new Promise((resolve) => {
  let left = n
  const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
  requestAnimationFrame(step)
}), count)

async function checkBinding(browser, baseUrl, name, route, scrolled = null) {
  const { page, errors } = await openFixture(browser, baseUrl, DPR, `engine=native&note=${WHOLE_NOTE}&ancestorScale=${ANCESTOR_SCALE}${scrolled?.query ?? ''}`, route, { focus: false })
  try {
    if (scrolled) {
      const { axis, scrollPx } = scrolled
      await page.evaluate(([dx, dy]) => window.scrollBy(dx, dy), axis === 'x' ? [scrollPx, 0] : [0, scrollPx])
      await frames(page, 5)
      const view = await page.evaluate(() => {
        const form = document.getElementById('form').getBoundingClientRect()
        return { scrollX: window.scrollX, scrollY: window.scrollY, formLeft: form.left, formTop: form.top, innerWidth, innerHeight }
      })
      const scrolledBy = axis === 'x' ? view.scrollX : view.scrollY
      const formStart = axis === 'x' ? view.formLeft : view.formTop
      const windowSpan = axis === 'x' ? view.innerWidth : view.innerHeight
      assert.ok(scrolledBy === scrollPx && formStart >= 0 && formStart < windowSpan, `${name}: the scroll did not bring the form into view (${JSON.stringify(view)})`)
    }
    await enterScene(page, true)
    if (scrolled) {
      const pattern = MOVED_ON_AXIS[scrolled.axis].source
      const moved = await page.evaluate((source) => [...document.querySelectorAll('canvas')].some((canvas) => new RegExp(source).test(canvas.style.transform)), pattern)
      assert.ok(moved, `${name}: no canvas's scroll window moved along ${scrolled.axis}, so the case does not exercise its translation`)
    }
    const slot = await page.evaluate(() => {
      const rect = document.getElementById('form').getBoundingClientRect()
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    })
    const expected = Object.fromEntries(Object.entries(slot).map(([edge, value]) => [edge, value * DPR]))
    const drawn = await inkBox(page)
    assert.ok(drawn, `${name}: nothing drew the form under scale(${ANCESTOR_SCALE})`)
    await page.evaluate(() => { for (const canvas of document.querySelectorAll('canvas')) canvas.style.visibility = 'hidden' })
    const pageOnly = await inkBox(page)
    await page.evaluate(() => { for (const canvas of document.querySelectorAll('canvas')) canvas.style.visibility = '' })
    assert.equal(pageOnly, null, `${name}: the page still paints the form while it is in the scene`)
    for (const edge of ['left', 'top', 'right', 'bottom']) {
      assert.ok(Math.abs(drawn[edge] - expected[edge]) <= EDGE_SLACK, `${name} under scale(${ANCESTOR_SCALE}): the scene drew the form's ${edge} edge at ${drawn[edge]} device px, its page box is at ${expected[edge]}`)
    }
    const field = await page.evaluate(() => {
      const rect = document.getElementById('email').getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    })
    await page.mouse.click(field.x, field.y)
    const focused = await page.evaluate(() => document.activeElement?.id ?? null)
    assert.equal(focused, 'email', `${name} under scale(${ANCESTOR_SCALE}): a click on the drawn field focused ${focused}`)
    const storeScales = await page.evaluate(() => window.captureFidelityProof.storeScales())
    assert.deepEqual(storeScales, [DPR * ANCESTOR_SCALE], `${name} under scale(${ANCESTOR_SCALE}): the store scales are ${JSON.stringify(storeScales)}, the form covers ${DPR * ANCESTOR_SCALE} device px per CSS px`)
    assert.deepEqual(errors, [], `${name} scaled ancestor errors: ${errors.join('; ')}`)
    return { slot: expected, drawn, storeScales }
  } finally {
    await page.close()
  }
}

export async function checkScaledAncestor(browser, baseUrl) {
  return {
    gpu: await checkBinding(browser, baseUrl, '/gpu', GPU_FIXTURE),
    root: await checkBinding(browser, baseUrl, 'root', ROOT_FIXTURE),
    gpuScrolledDown: await checkBinding(browser, baseUrl, '/gpu scrolled down', GPU_FIXTURE, SCROLLED_DOWN),
    gpuScrolledRight: await checkBinding(browser, baseUrl, '/gpu scrolled right', GPU_FIXTURE, SCROLLED_RIGHT),
  }
}
