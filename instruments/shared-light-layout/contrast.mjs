import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { inks } from '../../registry/finishes/finishes.ts'

const [url, folder] = process.argv.slice(2)
assert.ok(url && folder, 'Pass the layout origin and an output directory')
mkdirSync(folder, { recursive: true })
const browser = await puppeteer.launch({
  executablePath: requireChrome(),
  headless: true,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement'],
})
try {
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 820, deviceScaleFactor: 2 })
  await page.goto(url)
  await page.waitForFunction(() => window.layoutTest?.diagnostics().accepted.includes('mark'), { timeout: 30000 })
  await page.evaluate(() => window.layoutTest.settle())
  const results = []
  for (const state of ['unmarked', 'marked']) {
    if (state === 'marked') {
      await page.evaluate(() => window.layoutTest.original('mark', 'button').focus())
      await page.keyboard.press('Space')
      await page.waitForFunction(() => window.layoutTest.diagnostics().marks === 1)
      await page.mouse.move(0, 0)
      await page.evaluate(() => document.activeElement?.blur())
    }
    for (const [position, x, y] of [
      ['left', 0.18, 0.22],
      ['right', 0.82, 0.74],
    ]) {
      await page.evaluate((x, y) => window.layoutTest.setLight(x, y), x, y)
      await page.evaluate(() => window.layoutTest.settle())
      const geometry = await page.evaluate(() => {
        const button = window.layoutTest.original('mark', 'button')
        const part = button.closest('[data-content="mark"]').getBoundingClientRect()
        const slot = document.querySelector('[data-part="mark"]').getBoundingClientRect()
        const text = [...button.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim())
        const range = document.createRange()
        range.selectNodeContents(text)
        const r = range.getBoundingClientRect()
        return {
          clip: {
            x: Math.floor(slot.x + ((r.x - part.x) * slot.width) / part.width) - 1,
            y: Math.floor(slot.y + ((r.y - part.y) * slot.height) / part.height) - 1,
            width: Math.ceil((r.width * slot.width) / part.width) + 2,
            height: Math.ceil((r.height * slot.height) / part.height) + 2,
          },
          label: text.textContent,
          ink: getComputedStyle(button).color,
          font: getComputedStyle(button).font,
        }
      })
      const shots = {}
      for (const [name, ink] of [
        ['preset', inks['glass-frosted'].ink],
        ['background', 'transparent'],
        ['black', '#000'],
        ['white', '#fff'],
        ['light', '#f4f5ef'],
        ['repeat', 'transparent'],
      ]) {
        const change = await page.evaluate((color) => {
          const before = window.layoutTest.diagnostics().sources.reduce((n, s) => n + s.paints, 0)
          const button = window.layoutTest.original('mark', 'button')
          const old = getComputedStyle(button).color
          button.style.color = color
          return { before, changed: getComputedStyle(button).color !== old }
        }, ink)
        if (change.changed)
          await page.waitForFunction(
            (n) => window.layoutTest.diagnostics().sources.reduce((v, s) => v + s.paints, 0) > n,
            {},
            change.before,
          )
        await page.evaluate(() => window.layoutTest.settle())
        shots[name] = await page.screenshot({
          clip: geometry.clip,
          captureBeyondViewport: false,
          encoding: 'base64',
        })
      }
      const measurement = await page.evaluate(async (shots) => {
        const pixels = {}
        for (const [name, png] of Object.entries(shots)) {
          const img = new Image()
          img.src = 'data:image/png;base64,' + png
          await img.decode()
          const c = document.createElement('canvas')
          c.width = img.width
          c.height = img.height
          const ctx = c.getContext('2d')
          ctx.drawImage(img, 0, 0)
          pixels[name] = ctx.getImageData(0, 0, c.width, c.height).data
        }
        const luma = (data, i) => {
          const rgb = [0, 1, 2].map((j) => {
            const s = data[i + j] / 255
            return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
          })
          return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
        }
        const stats = { preset: [], light: [] }
        let maxRepeat = 0
        for (let i = 0; i < pixels.black.length; i += 4) {
          const channels = [0, 1, 2]
          maxRepeat = Math.max(
            maxRepeat,
            ...channels.map((j) => Math.abs(pixels.repeat[i + j] - pixels.background[i + j])),
          )
          if (!channels.every((j) => pixels.white[i + j] - pixels.black[i + j] >= 230)) continue
          const background = luma(pixels.background, i)
          for (const name of Object.keys(stats)) {
            const foreground = luma(pixels[name], i)
            stats[name].push(
              (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05),
            )
          }
        }
        return {
          maxRepeat,
          ink: Object.fromEntries(
            Object.entries(stats).map(([k, v]) => {
              v.sort((a, b) => a - b)
              return [
                k,
                {
                  samples: v.length,
                  min: v[0],
                  median: v[Math.floor(v.length / 2)],
                  max: v.at(-1),
                  below45: v.filter((n) => n < 4.5).length,
                },
              ]
            }),
          ),
        }
      }, shots)
      assert.ok(
        measurement.maxRepeat <= 1 && measurement.ink.preset.samples >= 20,
        'Unstable background or insufficient opaque glyph samples',
      )
      const engine = await page.evaluate(() => window.layoutTest.result.engine)
      results.push({ state, position, browser: await browser.version(), engine, geometry, measurement })
      for (const name of Object.keys(shots))
        writeFileSync(path.join(folder, `${state}-${position}-${name}.png`), Buffer.from(shots[name], 'base64'))
      await page.evaluate(() => window.layoutTest.original('mark', 'button').style.removeProperty('color'))
      await page.evaluate(() => window.layoutTest.settle())
    }
  }
  writeFileSync(path.join(folder, 'contrast.json'), JSON.stringify(results, null, 2))
  console.log(
    JSON.stringify(results.map((r) => ({ state: r.state, position: r.position, ink: r.measurement.ink }))),
  )
} finally {
  await browser.close()
}
