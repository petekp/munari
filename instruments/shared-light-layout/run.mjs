import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { installPassTimer } from '../passTimer.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { summarize } from './report.mjs'

const [url, folder, engine = 'html-in-canvas'] = process.argv.slice(2)
assert.ok(
  url && folder && ['html-in-canvas', 'snapdom'].includes(engine),
  'Pass server URL, output directory and optional engine',
)
mkdirSync(folder, { recursive: true })
const browser = await launchChrome({
  executablePath: requireChrome(),
  headless: true,
  args: [
    ...WEBGPU_CHROME_ARGS,
    (engine === 'snapdom' ? '--disable-features=' : '--enable-features=') + 'CanvasDrawElement',
    '--ignore-gpu-blocklist',
  ],
})
try {
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(installPassTimer)
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  await page.setViewport({ width: 1280, height: 820, deviceScaleFactor: 2 })
  const target = new URL(url)
  target.searchParams.set('run', '1')
  if (process.argv.includes('--raised')) target.searchParams.set('overlap', 'raised')
  await page.goto(target.href, { waitUntil: 'domcontentloaded' })
  const waitState = async (states, timeout) =>
    page.waitForFunction(
      (names) => names.includes(document.querySelector('#message')?.dataset.step),
      { timeout },
      states,
    )
  await waitState(['tap', 'error'], 220000)
  const stage = () => page.$eval('#message', (e) => ({ step: e.dataset.step, text: e.textContent }))
  assert.equal((await stage()).step, 'tap', (await stage()).text)
  const box = await page.evaluate(() => window.layoutTest.markerBox())
  await page.mouse.click(box.x, box.y)
  await waitState(['done', 'error'], 16000)
  assert.equal((await stage()).step, 'done', (await stage()).text)
  const data = await page.evaluate(() => window.layoutTest.result)
  writeFileSync(path.join(folder, engine + '.json'), JSON.stringify(data))
  assert.equal(data.engine, engine, 'Actual capture engine differs from requested engine')
  const ref = await page.evaluateHandle(() => window.layoutTest.original('settings', 'input[type=text]'))
  const mapped = async (part, selector) => {
    await page.evaluate((id, sel) => window.layoutTest.controlPoint(id, sel), part, selector)
    await page.evaluate(() => window.layoutTest.settle())
    return page.evaluate((id, sel) => window.layoutTest.controlPoint(id, sel), part, selector)
  }
  const field = await mapped('settings', 'input[type=text]')
  const band = await page.evaluate(() => {
    const status = window.layoutTest.original('settings', 'form .mf-row .mf-fine')
    const save = window.layoutTest.original('settings', 'button[type=submit]')
    const source = status.closest('[data-content=settings]').getBoundingClientRect()
    const slot = document.querySelector('[data-part=settings]').getBoundingClientRect()
    const text = status.getBoundingClientRect(),
      right = save.getBoundingClientRect().left
    return {
      x: Math.ceil(slot.x + text.x - source.x),
      y: Math.floor(slot.y + text.y - source.y),
      width: Math.floor(right - text.x - 4),
      height: Math.ceil(text.height),
    }
  })
  await page.mouse.move(0, 0)
  await page.evaluate(() => window.layoutTest.settle())
  const sample = () => page.screenshot({ clip: band, captureBeyondViewport: false, encoding: 'base64' })
  const originalText = await sample(),
    repeatText = await sample()
  await page.mouse.click(field.x, field.y)
  const focused = await page.evaluate((el) => document.activeElement === el, ref)
  if (focused) {
    await page.keyboard.press('Home')
    await page.keyboard.down('Shift')
    await page.keyboard.press('End')
    await page.keyboard.up('Shift')
    await page.keyboard.type('Marsh take', { delay: 45 })
    await page.keyboard.press('Enter')
  }
  await page.evaluate(() => window.layoutTest.settle())
  const saved = await page.evaluate(
    (el) => ({
      value: el.value,
      same: el === window.layoutTest.original('settings', 'input[type=text]'),
      submitted: el.form?.textContent.includes('Saved “Marsh take”'),
    }),
    ref,
  )
  await page.mouse.move(0, 0)
  await page.evaluate(() => window.layoutTest.settle())
  const savedText = await sample()
  const textPixels = await page.evaluate(
    async (shots) => {
      const images = []
      for (const png of shots) {
        const img = new Image()
        img.src = 'data:image/png;base64,' + png
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.width
        canvas.height = img.height
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0)
        images.push(ctx.getImageData(0, 0, img.width, img.height).data)
      }
      function count(a, b) {
        let changed = 0
        for (let i = 0; i < a.length; i += 4)
          if ([0, 1, 2].some((k) => Math.abs(a[i + k] - b[i + k]) > 20)) changed++
        return changed
      }
      return {
        repeat: count(images[0], images[1]),
        changed: count(images[0], images[2]),
        total: images[0].length / 4,
      }
    },
    [originalText, repeatText, savedText],
  )
  for (const [name, bytes] of [
    ['before', originalText],
    ['repeat', repeatText],
    ['after', savedText],
  ]) {
    writeFileSync(path.join(folder, engine + '-confirmation-' + name + '.png'), Buffer.from(bytes, 'base64'))
  }
  const before = await page.$eval('[data-part=recorder]', (e) => e.getBoundingClientRect().left)
  await page.setViewport({ width: 760, height: 840, deviceScaleFactor: 2 })
  await page.evaluate(() => window.layoutTest.settle())
  const next = await mapped('take-3', 'button')
  await page.mouse.click(next.x, next.y)
  await page.evaluate(() => window.layoutTest.settle())
  const after = await page.evaluate(
    (el) => ({
      same: el === window.layoutTest.original('settings', 'input[type=text]'),
      value: el.value,
      selected: window.layoutTest.original('take-3', 'button')?.getAttribute('aria-pressed'),
      heading: window.layoutTest.original('waveform', 'h3')?.textContent,
      recorderLeft: document.querySelector('[data-part=recorder]').getBoundingClientRect().left,
    }),
    ref,
  )
  const controls = { focused, saved, textPixels, before, after, errors }
  writeFileSync(path.join(folder, engine + '-controls.json'), JSON.stringify(controls, null, 2))
  await page.setViewport({ width: 1280, height: 820, deviceScaleFactor: 2 })
  await page.evaluate(() => {
    document.getElementById('studio-scroll').scrollTop = 0
    document.activeElement?.blur()
  })
  await page.mouse.move(0, 0)
  for (const [name, x, y] of [
    ['left', 0.18, 0.22],
    ['right', 0.82, 0.74],
  ]) {
    await page.evaluate((a, b) => window.layoutTest.setLight(a, b), x, y)
    await page.evaluate(() => window.layoutTest.settle())
    await page.screenshot({ path: path.join(folder, engine + '-' + name + '.png') })
  }
  console.log(
    JSON.stringify({ engine, trip: data.trip, mark: data.interaction?.marks, focused, saved, after, errors }),
  )
  const assessment = summarize(data)
  assert.ok(assessment.faultCaught, 'The disconnected row was not identified')
  for (const mode of ['opaque', 'glass']) {
    assert.deepEqual(assessment.pictures[mode].misses, [])
    assert.deepEqual(assessment.pictures[mode].uncovered, [])
  }
  assert.ok(focused && saved.same && saved.submitted && saved.value === 'Marsh take')
  assert.ok(
    textPixels.changed > textPixels.repeat + 8,
    'No independently visible response in the save confirmation',
  )
  assert.ok(
    after.same &&
      after.value === saved.value &&
      after.selected === 'true' &&
      after.heading === 'North platform' &&
      before !== after.recorderLeft,
  )
  assert.ok(
    data.interaction.marks === 1 &&
      data.interaction.pressed === 'true' &&
      data.interaction.before.blue > 0 &&
      data.interaction.after.green > 0,
  )
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
