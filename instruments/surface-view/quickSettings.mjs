// Quick settings — the first submitted glass and the cost of folding the
// running lab around one control. Run after npm run build -w @munari/lab.
// One fresh page per capture engine shares the same local server and browser.
// The first timestamp includes navigation and setup. TaskDuration includes
// input and observation. Neither measures GPU execution or physical display.

import assert from 'node:assert/strict'
import path from 'node:path'
import { preview } from 'vite'
import { assertEngine, reportedEngine } from '../captureEngineNames.ts'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { waitForCanvasSettle } from '../gpuSettle.mjs'
import { watchPageErrors } from '../pageErrors.mjs'
import { CAPTURE_CHROME_ARGS } from '../webgpuChrome.mjs'

const root = path.resolve(import.meta.dirname, '../../apps/lab')
const server = await preview({ root, configFile: false, logLevel: 'error', preview: { host: '127.0.0.1', port: 0 } })
const url = `http://127.0.0.1:${server.httpServer.address().port}/?scene=quick-settings&bare`
const browser = await launchChrome({ executablePath: requireChrome(), headless: true, args: CAPTURE_CHROME_ARGS })

async function fold(page) {
  const grip = await page.$('.qs-grip')
  const box = await grip.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  const idle = () => waitForCanvasSettle(page, () => page.evaluate(() => window.__munari.gpuStats()), 'Quick settings', 6000)
  await idle()
  await page.evaluate(() => {
    const stats = () => window.__munari.gpuStats()
    const initial = stats().renderCount
    const frames = []
    let last = initial
    let frame
    function sample(t) {
      const { renderCount } = stats()
      if (last !== renderCount) {
        frames.push({ t, renders: renderCount - last })
        last = renderCount
      }
      frame = requestAnimationFrame(sample)
    }
    frame = requestAnimationFrame(sample)
    window.finishFold = () => {
      cancelAnimationFrame(frame)
      return { frames, submissions: stats().renderCount - initial }
    }
  })
  const before = await page.metrics()
  await page.mouse.down()
  await page.mouse.move(x, y - 145, { steps: 18 })
  const held = await page.$eval('.qs-sheet', panel => panel.offsetHeight)
  await page.mouse.move(x + 25, y - 64, { steps: 10 })
  await page.waitForFunction(h => {
    const panel = document.querySelector('.qs-sheet')
    return panel.dataset.motion === 'held' && panel.offsetHeight > h
  }, {}, held)
  await page.mouse.move(x - 60, y - 210, { steps: 16 })
  await page.mouse.up()
  await page.waitForFunction(() => document.querySelector('.qs-sheet').dataset.motion === 'compact')
  await idle()
  const after = await page.metrics()
  const { frames, submissions } = await page.evaluate(() => window.finishFold())
  assert.ok(frames.length > 1)
  assert.equal(frames.reduce((n, frame) => n + frame.renders, 0), submissions)
  const gaps = frames.slice(1).map(({ t }, i) => t - frames[i].t)
  const taskMs = (after.TaskDuration - before.TaskDuration) * 1000
  assert.ok(taskMs > 0)
  return { taskMs, taskMsPerFrame: taskMs / frames.length, frames: frames.length, submissions, longestGapMs: Math.max(...gaps) }
}

async function moveControl(page, input) {
  const origin = await page.evaluate(node => {
    const row = node.closest('.qs-row')
    const icon = row.querySelector('.qs-pin-toggle').getBoundingClientRect()
    const view = document.querySelector('#qs-brightness').getBoundingClientRect()
    return { x: view.left + icon.left - row.getBoundingClientRect().left + icon.width / 2, y: view.top + view.height / 2 }
  }, input)
  await page.mouse.move(origin.x, origin.y)
  await page.mouse.down()
  await page.mouse.move(origin.x + 80, 570, { steps: 14 })
  await page.mouse.up()
  await page.waitForSelector('.qs-pin[data-extended=true] #qs-pinned[data-munari-view=ready]')
  await waitForCanvasSettle(page, () => page.evaluate(() => window.__munari.gpuStats()), 'Floating brightness', 6000)
  const start = await page.evaluate(node => {
    const slider = node.getBoundingClientRect()
    const source = node.closest('.qs-widget').getBoundingClientRect()
    const view = document.querySelector('#qs-pinned').getBoundingClientRect()
    return { x: view.x + slider.x - source.x + slider.width / 2, y: view.y + view.height / 2, width: slider.width }
  }, input)
  const releases = []
  await page.exposeFunction('recordRelease', type => releases.push(type))
  await page.evaluate(node => {
    for (const type of ['pointerup', 'pointercancel']) node.closest('label').addEventListener(type, event => window.recordRelease(event.type))
  }, input)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.$eval('.qs-search input', field => { field.focus(); field.select() })
  await page.keyboard.type('sound')
  await page.waitForFunction(() => !document.querySelector('#qs-brightness')
    && document.querySelector('#qs-mute')?.dataset.munariView === 'ready')
  await page.mouse.move(start.x - start.width / 4, start.y, { steps: 8 })
  await page.mouse.up()
  await waitForCanvasSettle(page, () => page.evaluate(() => window.__munari.gpuStats()), 'Released brightness', 6000)
  const changed = await page.evaluate(node => ({
    same: node === document.querySelector('input[aria-label=Brightness]'),
    value: node.valueAsNumber,
  }), input)
  assert.deepEqual(changed, { same: true, value: 26 })
  assert.deepEqual(releases, ['pointerup'])
  const icon = await page.$('.qs-move')
  const handle = await icon.boundingBox()
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(origin.x, origin.y, { steps: 14 })
  await page.mouse.up()
  await page.waitForFunction(() => !document.querySelector('.qs-pin'))
  assert.equal(await page.$eval('.qs-search input', field => field.value), 'sound')
}

async function measure(snapdom) {
  const page = await browser.newPage()
  const errors = watchPageErrors(page)
  try {
    await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 2 })
    await page.goto(url + (snapdom ? '&capture=snapdom' : ''), { waitUntil: 'domcontentloaded' })
    const first = await page.waitForFunction(() => {
      const glass = document.querySelector('.qs-sheet')?.dataset.glass === 'true'
      const drawn = document.querySelectorAll('.qs-view[data-munari-view=ready]').length
      return glass && drawn === 4 && performance.now()
    })
    const firstViewMs = await first.jsonValue()
    await assertEngine(page, snapdom)
    const original = await page.$('input[aria-label=Brightness]')
    await page.type('.qs-search input', 'display')
    await page.waitForFunction(() => document.querySelector('#qs-contrast')?.dataset.munariView === 'ready'
      && document.querySelector('.qs-sheet').dataset.motion === 'open')
    const point = await page.evaluate(input => {
      const view = document.querySelector('#qs-brightness').getBoundingClientRect()
      const row = input.closest('.qs-row').getBoundingClientRect()
      const rect = input.getBoundingClientRect()
      return { x: view.x + rect.x - row.x + rect.width / 2, y: view.y + rect.y - row.y + rect.height / 2 }
    }, original)
    await page.mouse.click(point.x, point.y)
    await page.waitForFunction(node => node.value === '50', {}, original)
    const cost = await fold(page)
    const kept = await page.evaluate(input => ({
      same: document.querySelector('input[aria-label=Brightness]') === input,
      value: input.value,
      visible: Array.from(document.querySelectorAll('.qs-view[data-munari-view=ready]'), node => node.id),
    }), original)
    assert.deepEqual(kept, { same: true, value: '50', visible: ['qs-brightness'] })
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(node => node.value === '51', {}, original)
    await moveControl(page, original)
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({ engine: await reportedEngine(page), firstViewMs, ...cost }))
  } finally {
    await page.close()
  }
}

try {
  await measure(false)
  await measure(true)
} finally {
  await browser.close()
  await server.close()
}
