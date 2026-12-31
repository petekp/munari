// Surface.View — two scales of one control, an inclusive range, a whole
// Surface and a missing anchor. The screenshot and the event target answer
// separate questions. A forwarded down alone cannot prove the right picture.

import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import puppeteer from 'puppeteer-core'
import { HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE } from '../captureEngineNames.ts'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { fixturePagePlugin } from '../gpu-runtime/helpers.mjs'
import { waitForCanvasSettle } from '../gpuSettle.mjs'
import { watchPageErrors } from '../pageErrors.mjs'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'

const root = path.resolve(import.meta.dirname, '../../apps/lab')
const route = '/__surface-view.html'
const fixture = fixturePagePlugin('surface-view', { [route]: '../surface-view/surfaceViewFixture.tsx' })
const server = await createServer({ configFile: path.join(root, 'vite.config.ts'), root, logLevel: 'error',
  server: { host: '127.0.0.1', port: 0 }, plugins: [fixture] })
const endpoint = process.env.VIEW_CDP
const browser = endpoint ? await puppeteer.connect({ browserWSEndpoint: endpoint }) :
  await launchChrome({ executablePath: findChrome(), headless: true, args: CAPTURE_CHROME_ARGS })

const idle = (page, request) => waitForCanvasSettle(
  page, () => page.evaluate(() => window.board.stats()), 'Surface.View', 6000, { request },
)

// Opaque interior pixels, away from antialiased edges. A wrong anchor
// must fail even if the original button below that crop still clicks.
async function colors(page, dpr, expected) {
  const png = await page.screenshot({ encoding: 'base64' })
  const samples = await page.evaluate(async (url, scale, points) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + url
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(img, 0, 0)
    return points.map(([x, y]) => [...ctx.getImageData(x * scale, y * scale, 1, 1).data].slice(0, 3))
  }, png, dpr, expected)
  const rgb = samples.map(values => values.map(value => value.toString(16).padStart(2, '0')).join(''))
  assert.deepEqual(rgb, expected.map(([, , color]) => color))
}

const shown = page => page.waitForFunction(() => document.querySelectorAll('[data-munari-view=ready]').length === 3)
const events = page => page.evaluate(() => window.board.events.splice(0))

async function presses(page, dpr, original) {
  const both = color => [
    [236, 42, color], [500, 60, color], [361, 17, 'ffffff'], [61, 212, 'f88018'],
    [530, 244, 'da3030'], [48, 365, '9f47e0'], [118, 365, color], [241, 373, 'ffffff'],
  ]
  await colors(page, dpr, both('2060e0'))
  assert.equal(await page.evaluate(() => window.board.sources()), 1)
  assert.equal(await page.evaluate(() => document.querySelectorAll('#blue').length), 1)
  await idle(page, () => page.mouse.click(500, 60))
  const tap = await events(page)
  assert.deepEqual(tap.map(e => [e.type, e.control]), [['pointerdown', 'blue'], ['pointerup', 'blue']])
  assert.ok(Math.abs(tap[0].x - 70) < 1 && Math.abs(tap[0].y - 22) < 1, JSON.stringify(tap))
  await colors(page, dpr, both('33b266'))
  assert.equal(await page.evaluate(el => document.getElementById('blue') === el, original), true)
  await page.mouse.down()
  await page.$eval('#whole', el => { el.style.opacity = '0' })
  await page.waitForFunction(() => document.getElementById('whole').dataset.munariView === 'pending')
  await page.mouse.move(154, 224)
  await page.mouse.up()
  const drag = await events(page)
  assert.deepEqual(drag.map(e => [e.type, e.control]), [['pointerdown', 'blue'], ['pointermove', 'blue'], ['pointerup', 'blue']])
  assert.ok(Math.abs(drag[1].x + 103) < 1 && Math.abs(drag[1].y - 104) < 1, JSON.stringify(drag))
  await page.$eval('#whole', el => { el.style.opacity = '' })
  await shown(page)
  await page.mouse.move(460, 76)
  await page.mouse.down()
  await page.evaluate(() => window.board.remove())
  await page.waitForFunction(() => window.board.events.some(event => event.type === 'pointercancel'))
  await page.mouse.up()
  const lost = await events(page)
  assert.deepEqual(lost.map(e => e.type), ['pointerdown', 'pointercancel'])
  await page.evaluate(() => window.board.restore())
  await shown(page)
  await idle(page)
  await page.touchscreen.tap(446, 220)
  const touch = await events(page)
  assert.deepEqual(touch.map(e => [e.type, e.control, e.pointer]), [['pointerdown', 'red', 'touch'], ['pointerup', 'red', 'touch']])
  await page.mouse.move(480, 58)
  await page.mouse.down()
  await page.evaluate(() => window.board.retarget())
  await page.waitForFunction(() => window.board.events.some(event => event.type === 'pointercancel'))
  await page.mouse.up()
  assert.deepEqual((await events(page)).map(e => [e.type, e.control]), [['pointerdown', 'blue'], ['pointercancel', 'blue']])
  await idle(page)
  await colors(page, dpr, [[480, 58, 'da3030']])
  await page.mouse.move(73, 241)
  await page.mouse.down()
  await page.mouse.move(449, 245)
  await page.mouse.up()
  const inside = await events(page)
  assert.deepEqual(inside.map(e => [e.type, e.control]), [
    ['pointerdown', 'orange'], ['pointermove', 'orange'], ['pointerup', 'orange'],
  ])
  await page.evaluate(() => window.board.scene(false))
  await page.waitForFunction(() => window.board.presentation === 'page' && !document.querySelector('[data-munari-view=ready]'))
  await idle(page)
  await colors(page, dpr, [[236, 42, '33b266'], [500, 60, 'ffffff'], [530, 244, 'ffffff']])
  assert.equal(await page.evaluate(el => document.getElementById('blue') === el, original), true)
  await page.mouse.click(236, 42)
  assert.deepEqual((await events(page)).map(e => e.type), ['pointerdown', 'pointerup'])
}

// Paired manual frames, in alternating order on the same warmed canvas.
// This times synchronous JS submission. It excludes display and GPU time.
async function frameCost(page) {
  const pairs = []
  const block = async visible => {
    await page.evaluate(value => window.board.views(value), visible)
    if (visible) await shown(page)
    await idle(page)
    return page.evaluate(async () => {
      const { board } = window
      board.manual(true)
      const times = []
      for (let n = 0; n < 20; n++) {
        // fixed-wait: sample one submission per browser frame so a block never queues the entire run at once.
        await new Promise(requestAnimationFrame)
        const before = board.stats().renderCount
        const start = performance.now()
        const { stepped, renderCount } = board.step()
        const ms = performance.now() - start
        if (!stepped || renderCount !== before + 1) throw new Error('Missing manual frame')
        times.push(ms)
      }
      board.manual(false)
      return times.reduce((a, b) => a + b) / times.length
    })
  }
  for (let i = 0; i < 4; i++) {
    const viewsFirst = i % 2 === 0
    const a = await block(viewsFirst)
    const b = await block(!viewsFirst)
    const [sourceMs, viewsMs] = viewsFirst ? [b, a] : [a, b]
    pairs.push({ sourceMs, viewsMs, extraMs: viewsMs - sourceMs })
  }
  const ordered = pairs.map(p => p.extraMs).sort((a, b) => a - b)
  await page.evaluate(() => window.board.views(true))
  await shown(page)
  await idle(page)
  return { pairs, medianExtraMs: (ordered[1] + ordered[2]) / 2 }
}

async function exercise(url, engine, dpr) {
  const page = await browser.newPage()
  await page.setViewport({ width: 760, height: 500, deviceScaleFactor: dpr, hasTouch: true })
  const errors = watchPageErrors(page, [], console.error)
  page.setDefaultTimeout(10000)
  try {
    await page.goto(url + (engine === SNAPDOM_ENGINE ? '?snapdom' : ''), { waitUntil: 'load' })
    await page.waitForFunction(() => window.board?.presentation === 'scene')
    assert.equal(await page.evaluate(() => window.board.engine), engine)
    const original = await page.$('#blue')
    const elapsed = await page.evaluate(async () => {
      const started = performance.now()
      window.board.views(true)
      await new Promise((resolve, reject) => {
        const sample = () => {
          if (document.querySelectorAll('[data-munari-view=ready]').length === 3) return resolve()
          if (performance.now() - started > 7000) return reject(new Error('The views did not draw'))
          requestAnimationFrame(sample)
        }
        sample()
      })
      return performance.now() - started
    })
    await idle(page)
    const costs = process.env.VIEW_COST === '0' ? undefined : await frameCost(page)
    await presses(page, dpr, original)
    console.log(JSON.stringify({ engine, dpr, firstViewMs: elapsed, ...costs }))
    assert.deepEqual(errors, [])
  } catch (error) {
    console.error(await page.evaluate(() => JSON.stringify({
      engine: window.board?.engine, stats: window.board?.stats(), presentation: window.board?.presentation,
      views: [...document.querySelectorAll('[id]')].map(el => [el.id, el.dataset.munariView]),
    })))
    throw error
  } finally {
    if (process.env.VIEW_OUT) await page.screenshot({ path: process.env.VIEW_OUT })
    await page.close()
  }
}

async function onlyViews(url) {
  const page = await browser.newPage()
  const errors = watchPageErrors(page, [], console.error)
  page.setDefaultTimeout(10000)
  try {
    await page.goto(url + '?only')
    await shown(page)
    await page.waitForFunction(() => window.board.presentation === 'scene')
    await idle(page)
    await colors(page, 1, [[236, 42, 'ffffff'], [500, 60, '2060e0']])
    await idle(page, () => page.mouse.click(500, 60))
    await colors(page, 1, [[500, 60, '33b266']])
    await idle(page, () => page.$eval('#crop', el => { el.style.width = '120px' }))
    await colors(page, 1, [[412, 60, '33b266'], [520, 60, 'ffffff']])
    await events(page)
    await page.mouse.click(520, 60)
    assert.deepEqual(await events(page), [])
    await page.$eval('#crop', el => { el.style.opacity = '0' })
    await page.waitForFunction(() => document.getElementById('detail').dataset.munariView === 'pending')
    await colors(page, 1, [[412, 60, 'ffffff'], [530, 244, 'da3030']])
    await page.evaluate(() => {
      for (const id of ['row', 'whole']) document.getElementById(id).style.translate = '0 600px'
    })
    await page.waitForFunction(() => window.board.presentation === 'page')
    await colors(page, 1, [[236, 42, '33b266'], [530, 244, 'ffffff']])
    await page.$eval('#crop', el => { el.style.opacity = '1' })
    await page.waitForFunction(() => window.board.presentation === 'scene')
    await colors(page, 1, [[236, 42, 'ffffff'], [412, 60, '33b266']])
    await page.evaluate(() => window.board.views(false))
    await page.waitForFunction(() => window.board.presentation === 'page')
    await colors(page, 1, [[236, 42, '33b266'], [500, 60, 'ffffff']])
    assert.deepEqual(errors, [])
    console.log('View-only presentation and return passed')
  } finally {
    await page.close()
  }
}

try {
  await server.listen()
  const url = `http://127.0.0.1:${server.httpServer.address().port}${route}`
  await onlyViews(url)
  for (const engine of [HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE]) {
    for (const dpr of [1, 2]) await exercise(url, engine, dpr)
  }
} finally {
  await server.close()
  if (endpoint) browser.disconnect()
  else await browser.close()
}
