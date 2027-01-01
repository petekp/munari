// Surface width — /gpu Surfaces without `size` follow their container while
// the scene holds them. Each card under eleven kinds of container must first
// have the box it has on the page, so the lift itself changes no width. Then
// the window changes width and back, and each card must look and measure like
// one that was lifted at that width. The boxes alone would miss a stretched
// picture, and the picture alone would not say which card is wrong.
//
// WIDTH_FAULT=pinned gives each held page slot the width it had at the lift,
// the fault this check is for. WIDTH_FAULT=natural takes off the width of the
// slots that Munari pins. The run must fail with either.
//
// Limits: a flex row, a grid track and a box that shrinks to its content don't
// get narrower than the content's smallest width, and a held Surface's is its
// width at the lift. So `row`, `grid` and `fit` are not checked narrower than
// that. `flexible` and `capped` are the same row and box with that limit taken
// off in CSS. `shared` and `squeezed` share their row's width by content, so
// they can miss their page width and are checked only before the resize.

import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from '../checkServer.mjs'
import { HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE } from '../captureEngineNames.ts'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { fixturePagePlugin } from '../gpu-runtime/helpers.mjs'
import { waitForCanvasSettle } from '../gpuSettle.mjs'
import { watchPageErrors } from '../pageErrors.mjs'
import { decodePng } from '../quality/png.mjs'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'

const START = 420, HEIGHT = 760
const WIDTHS = [640, 300]
const ONLY_WIDER = ['row', 'grid', 'fit']
const SHARED_BY_CONTENT = ['shared', 'squeezed']
const fault = process.env.WIDTH_FAULT
if (fault && fault !== 'pinned' && fault !== 'natural') throw new Error('Unknown WIDTH_FAULT ' + fault)

const root = path.resolve(import.meta.dirname, '../../apps/lab')
const route = '/__surface-width.html'
const fixture = fixturePagePlugin('surface-width', { [route]: '../surface-width/surfaceWidthFixture.tsx' })
const server = await createServer({ configFile: path.join(root, 'vite.config.ts'), root, logLevel: 'error',
  server: { host: '127.0.0.1', port: 0 }, plugins: [fixture] })
const endpoint = process.env.WIDTH_CDP
const browser = endpoint ? await puppeteer.connect({ browserWSEndpoint: endpoint }) :
  await launchChrome({ executablePath: findChrome(), headless: true, args: CAPTURE_CHROME_ARGS })

async function settle(page, label) {
  // fixed-wait: the observers report a new width in the next frame, and until then the canvas is at rest.
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  await waitForCanvasSettle(page, () => page.evaluate(() => window.board.stats()), label, 6000)
}

async function open(url, width, presentation = 'scene') {
  const page = await browser.newPage()
  const errors = watchPageErrors(page, [], console.error)
  page.setDefaultTimeout(10000)
  await page.setViewport({ width, height: HEIGHT, deviceScaleFactor: 2 })
  await page.goto(url)
  await page.waitForFunction(wanted => window.board && window.board.layouts.every(name => (window.board.shown[name] ?? 'page') === wanted), {}, presentation)
  await settle(page, 'opened at ' + width)
  return { page, errors }
}

/** Each card's own size and the box its page slot holds on the page. */
const boxes = page => page.evaluate(() => Object.fromEntries(window.board.layouts.map(name => {
  const card = document.querySelector('[data-card=' + name + ']')
  const slot = document.querySelector('.' + name + ' [data-gpu-page-slot]').getBoundingClientRect()
  return [name, { card: [card.offsetWidth, card.offsetHeight], slot: [slot.left, slot.top, slot.width, slot.height] }]
})))

function differentPixels(a, b, [left, top, width, height]) {
  const x = decodePng(a), y = decodePng(b)
  let different = 0
  for (let row = Math.round(top * 2); row < Math.round((top + height) * 2); row++) {
    for (let column = Math.round(left * 2); column < Math.round((left + width) * 2); column++) {
      const at = (row * x.width + column) * (x.data.length / (x.width * x.height))
      if ([0, 1, 2].some(channel => Math.abs(x.data[at + channel] - y.data[at + channel]) > 2)) different++
    }
  }
  return different
}

let failed = 0
async function compare(page, fresh, engine, step, isNarrower) {
  await page.bringToFront()
  await settle(page, step)
  const moved = await boxes(page), picture = Buffer.from(await page.screenshot())
  await fresh.bringToFront()
  const expected = await boxes(fresh), expectedPicture = Buffer.from(await fresh.screenshot())
  for (const [name, box] of Object.entries(expected)) {
    const isMeasured = !SHARED_BY_CONTENT.includes(name) && (!isNarrower || !ONLY_WIDER.includes(name))
    const sameBox = JSON.stringify(moved[name]) === JSON.stringify(box)
    const pixels = sameBox ? differentPixels(picture, expectedPicture, box.slot) : null
    const passed = sameBox && pixels === 0
    if (isMeasured && !passed) failed++
    console.log([isMeasured ? (passed ? 'ok  ' : 'FAIL') : 'info', engine, step, name, JSON.stringify(moved[name]),
      sameBox ? pixels + ' pixels differ' : 'expected ' + JSON.stringify(box)].join(' | '))
  }
}

async function resize(url, engine, width) {
  const { page, errors } = await open(url, START)
  if (await page.evaluate(() => window.board.engine) !== engine) throw new Error('The page captures with another engine than ' + engine)
  if (fault) await page.evaluate(isPinned => {
    for (const slot of document.querySelectorAll('[data-gpu-page-slot]')) slot.style.width = isPinned ? slot.offsetWidth + 'px' : ''
  }, fault === 'pinned')
  await settle(page, 'lifted')
  const onPage = await open(url + (url.includes('?') ? '&' : '?') + 'page', START, 'page')
  const lifted = await boxes(page), native = await boxes(onPage.page)
  for (const [name, box] of Object.entries(native)) {
    const passed = JSON.stringify(lifted[name]) === JSON.stringify(box)
    if (!passed) failed++
    console.log([passed ? 'ok  ' : 'FAIL', engine, 'lifted at ' + START, name, JSON.stringify(lifted[name]),
      passed ? 'as on the page' : 'on the page ' + JSON.stringify(box)].join(' | '))
  }
  await onPage.page.close()
  const pageErrors = [errors, onPage.errors]
  for (const [from, to] of [[START, width], [width, START]]) {
    const fresh = await open(url, to)
    await page.bringToFront()
    await page.setViewport({ width: to, height: HEIGHT, deviceScaleFactor: 2 })
    await compare(page, fresh.page, engine, from + ' to ' + to, to < START)
    pageErrors.push(fresh.errors)
    await fresh.page.close()
  }
  const all = pageErrors.flat()
  if (all.length) { failed++; console.log('FAIL', all.join('; ')) }
  await page.close()
}

try {
  await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}${route}`
  for (const engine of [HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE]) {
    for (const width of WIDTHS) await resize(url + (engine === SNAPDOM_ENGINE ? '?snapdom' : ''), engine, width)
  }
} finally {
  await server.close()
  if (endpoint) await browser.disconnect()
  else await browser.close()
}
console.log(failed ? failed + ' cards are wrong' : 'Every card follows its container')
process.exitCode = failed ? 1 : 0
