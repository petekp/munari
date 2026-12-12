// probe:ride-glyph — whether Chrome draws a fixed composited box under a sub-pixel translated ancestor exactly as the page draws the same content in flow.
//
// decisions.md #113 cites this page. Under a 0.3 px translated ancestor, a
// snapDOM copy differs from the page on one glyph, and the differing frame
// shows the content in the fixed ride host. This page holds no Munari code:
// the handoff fixture's form, in flow (as the page slot holds it) and in a
// fixed box with `will-change: transform` placed over the same box (as the
// ride host sits). Measured 2026-12-11 on m2, Chrome 159, Metal: the fixed
// box drew 37 px off at DPR 1 and 117 px off at DPR 2, for either
// `transform-origin`; a box inside the slot, or a sibling with the slot's
// geometry and `translate`, drew exactly; with the form 260 px further right,
// the fixed box drew exactly too.
//
// The probe fails when any of those four facts stops holding, which makes
// #113's sentence stale. `RIDE_GLYPH_FAULT=no-shift` drops the ancestor's
// shift, so the fixed box must stop differing and the probe must fail. It
// compares page paint only; it does not run the gate's rig or a capture.

import puppeteer from 'puppeteer-core'
import { requireChrome } from '../findChrome.mjs'

const SHIFT_PX = process.env.RIDE_GLYPH_FAULT === 'no-shift' ? 0 : 0.3
const FORM_WIDTH = 340
const FORM_HEIGHT = 213
const TOP = 40

const CSS = `
  body { margin: 0; background: #fff; }
  .hf-form { width: ${FORM_WIDTH}px; padding: 14px 16px; box-sizing: border-box; background: #fff; color: #111; border: 1px solid #d0d0d0; font: 15px sans-serif; }
  .hf-form label { display: block; margin-bottom: 6px; }
  .hf-form input { display: block; width: 100%; box-sizing: border-box; height: 32px; margin-bottom: 8px; padding: 0 8px; border: 1px solid #8a8a8a; border-radius: 0; font: inherit; background: #fff; color: #111; caret-color: transparent; outline: none; }
  .hf-form input::placeholder { color: #767676; }
  .hf-form button { font: inherit; padding: 4px 12px; border: 1px solid #8a8a8a; background: #f2f2f2; color: #111; border-radius: 4px; }
  .hf-form p { margin: 8px 0 0; font-size: 13px; line-height: normal; color: #444; }
`
const FORM = '<div class="hf-form" id="form"><label for="email">Email address</label><input id="email" type="email" autocomplete="off" value="ada@example.com"><input id="name" type="text" autocomplete="off" placeholder="Your name"><button type="button">Save changes</button><p>We send one letter a month, and nothing else. Every letter ends with a link that takes your address off the list at once.</p></div>'

const shiftedAncestor = (left, shift, inner) => `<div style="padding:${TOP}px 0 0 ${left}px;transform:translate(${shift}px,${shift}px)">${inner}</div>`
const slotSpacer = `<div style="width:${FORM_WIDTH}px;height:${FORM_HEIGHT}px"></div>`
const slot = (shift, inner = '') => `<div style="will-change:transform;translate:${-shift}px ${-shift}px">${slotSpacer}${inner}</div>`
const fixedBox = (x, y, extra = '') => `<div style="position:fixed;left:0;top:0;width:${FORM_WIDTH}px;will-change:transform;transform:matrix(1,0,0,1,${x},${y});${extra}">${FORM}</div>`

const layouts = {
  plain: (left) => `<div style="padding:${TOP}px 0 0 ${left}px">${FORM}</div>`,
  fixedOriginCorner: (left, shift) => shiftedAncestor(left, shift, slotSpacer + fixedBox(left - shift, TOP - shift, 'transform-origin:0 0')),
  fixedOriginCenter: (left, shift) => shiftedAncestor(left, shift, slotSpacer + fixedBox(left - shift, TOP - shift)),
  insideSlot: (left, shift) => shiftedAncestor(left, shift, slot(shift, `<div style="position:absolute;left:0;top:0;width:${FORM_WIDTH}px;will-change:transform">${FORM}</div>`)),
  slotSibling: (left, shift) => shiftedAncestor(left, shift, slot(shift) + `<div style="position:absolute;left:${left}px;top:${TOP}px;width:${800 - left}px;height:${FORM_HEIGHT}px;will-change:transform;translate:${-shift}px ${-shift}px">${fixedBox(0, 0)}</div>`),
}

const EXPECTATIONS = [
  { left: 40, layout: 'fixedOriginCorner', differs: true },
  { left: 40, layout: 'fixedOriginCenter', differs: true },
  { left: 40, layout: 'insideSlot', differs: false },
  { left: 40, layout: 'slotSibling', differs: false },
  { left: 300, layout: 'fixedOriginCorner', differs: false },
]

async function shoot(page, html, left) {
  await page.setContent(`<!doctype html><style>${CSS}</style><body>${html}</body>`)
  await page.evaluate(() => document.fonts.ready)
  await page.focus('#email')
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))))
  await new Promise((resolve) => setTimeout(resolve, 150))
  return page.screenshot({ clip: { x: left, y: TOP, width: FORM_WIDTH, height: FORM_HEIGHT }, captureBeyondViewport: false, encoding: 'base64' })
}

function differingPixels(page, a, b) {
  return page.evaluate(async (first, second) => {
    const pixels = async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('no 2d context to decode a screenshot')
      context.drawImage(image, 0, 0)
      return context.getImageData(0, 0, canvas.width, canvas.height).data
    }
    const [x, y] = await Promise.all([pixels(first), pixels(second)])
    if (x.length !== y.length) throw new Error('screenshots differ in size')
    let count = 0
    let levels = 0
    for (let i = 0; i < x.length; i += 4) {
      const level = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2]))
      if (level > 0) count++
      levels = Math.max(levels, level)
    }
    return { count, levels }
  }, a, b)
}

const failures = []
for (const scale of [1, 2]) {
  const browser = await puppeteer.launch({ executablePath: requireChrome(), headless: true, defaultViewport: null,
    args: [`--force-device-scale-factor=${scale}`, '--window-size=800,600', '--hide-scrollbars'] })
  try {
    const page = await browser.newPage()
    if (scale === 1) console.log(`Chrome ${await browser.version()}, ancestor shift ${SHIFT_PX} px`)
    for (const { left, layout, differs } of EXPECTATIONS) {
      const plain = await shoot(page, layouts.plain(left), left)
      const shot = await shoot(page, layouts[layout](left, SHIFT_PX), left)
      const { count, levels } = await differingPixels(page, shot, plain)
      const holds = differs ? count > 0 : count === 0
      console.log(`DPR ${scale} left ${left} ${layout}: ${count} px differ, up to ${levels} levels (expected ${differs ? 'some' : 'none'})${holds ? '' : ' FAIL'}`)
      if (!holds) failures.push(`DPR ${scale} left ${left} ${layout}`)
    }
  } finally {
    await browser.close()
  }
}

if (failures.length > 0) {
  console.error(`decisions.md #113 no longer matches Chrome: ${failures.join('; ')}`)
  process.exitCode = 1
}
