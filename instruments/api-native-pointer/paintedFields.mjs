import assert from 'node:assert/strict'
import { decodePng } from '../quality/png.mjs'

async function pixel(page, x, y) {
  const sample = decodePng(
    Buffer.from(await page.screenshot({ clip: { x, y, width: 1, height: 1 }, captureBeyondViewport: false })),
  )
  const rgb = [...sample.data.subarray(0, 3)]
  const [highest, second] = [...rgb].sort((a, b) => b - a)
  assert.ok(highest - second > 30, 'Pixel does not clearly identify a field: ' + JSON.stringify(rgb))
  return { rgb, painted: rgb.indexOf(highest) }
}

export async function checkPaintedFields(browser, origin, rows) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.setViewport({ width: 800, height: 480, hasTouch: true, deviceScaleFactor: 2 })
    for (const route of ['relay', 'auto']) {
      for (const [scenario, left, right] of [
        ['unlit', 1, 1],
        ['reverse', 0, 0],
        ['first-writes', 1, 0],
        ['last-writes', 1, 1],
        ['both-write', 1, 0],
        ['dynamic', 1, 0],
        ['poster', 1, 0],
        ['overlay', 2, 1],
        ['overwrite', 1, 2],
        ['pass-through', 1, 1],
      ]) {
        for (const [x, expectedPixel] of [
          [235, left],
          [365, right],
        ]) {
          const count = scenario === 'overlay' || scenario === 'overwrite' ? 3 : 2
          await page.goto(origin + '?' + new URLSearchParams({ painted: scenario, route }))
          await page.waitForFunction(
            (n) => document.querySelectorAll('[data-field-slot][data-presentation="scene"]').length === n,
            {},
            count,
          )
          const adapter = await page.$eval('[data-painted-adapter]', (root) => root.dataset.paintedAdapter)
          assert.ok(adapter === 'hardware' || adapter === 'software')
          const y = 118
          const { rgb, painted } = await pixel(page, x, y)
          assert.equal(painted, expectedPixel, JSON.stringify({ scenario, x, route, rgb }))
          await page.touchscreen.tap(x, y)
          await page.keyboard.type('!')
          const fields = await page.evaluate(() => window.readPaintedFields())
          const target = scenario === 'pass-through' ? 0 : painted
          assert.equal(fields.length, count)
          for (const field of fields) {
            assert.equal(
              field.focused,
              field.index === target,
              JSON.stringify({ scenario, route, x, rgb, target, fields }),
            )
            assert.equal(field.value.replace('!', ''), 'Field ' + field.index)
            assert.equal(field.value.includes('!'), field.index === target)
          }
          rows.push({ which: 'painted field takes input', scenario, route, x, rgb, painted, target, fields, adapter })
        }
      }
    }
    await page.goto(origin + '?painted=unlit&swap')
    await page.waitForFunction(() => document.querySelectorAll('[data-presentation="scene"]').length === 2)
    for (const [i, expected] of [1, 0, 1].entries()) {
      const deadline = Date.now() + 5000
      let image = await pixel(page, 365, 118)
      while (image.painted !== expected && Date.now() < deadline) image = await pixel(page, 365, 118)
      assert.equal(image.painted, expected, 'Replacement did not paint')
      await page.touchscreen.tap(365, 118)
      await page.keyboard.type('!')
      const state = await page.evaluate(() => ({
        index: Number(document.activeElement.dataset.paintedField),
        values: window.readPaintedFields().map((f) => f.value),
      }))
      assert.equal(state.index, expected)
      rows.push({ which: 'material replacement updates input', expected, image, state })
      const edits = state.values.map((v) => v.split('!').length - 1)
      assert.deepEqual(
        edits,
        [
          [0, 1],
          [1, 1],
          [1, 2],
        ][i],
      )
      if (i < 2) await page.click('[data-change-depth]')
    }
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}
