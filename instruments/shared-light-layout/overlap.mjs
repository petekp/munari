import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const [url, output] = process.argv.slice(2)
assert.ok(url && output, 'Pass the layout origin and an output JSON file')
const result = []
for (const engine of ['html-in-canvas', 'snapdom']) {
  const browser = await puppeteer.launch({
    executablePath: requireChrome(),
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      (engine === 'snapdom' ? '--disable-features=' : '--enable-features=') + 'CanvasDrawElement',
      '--ignore-gpu-blocklist',
    ],
  })
  try {
    for (const [mode, depth, register] of [
      ['native', 'flat', 'base-first'],
      ['glass', 'flat', 'base-first'],
      ['glass', 'flat', 'glass-first'],
      ['glass', 'raised', 'base-first'],
    ]) {
      const page = await browser.newPage()
      await page.setViewport({ width: 1280, height: 820, deviceScaleFactor: 2 })
      await page.evaluateOnNewDocument(() => {
        window.layoutEvents = []
        for (const type of ['pointerdown', 'pointerup', 'click'])
          addEventListener(
            type,
            (event) => {
              const target = event.target
              if (!(target instanceof Element)) return
              window.layoutEvents.push({
                type,
                trusted: event.isTrusted,
                tag: target.localName,
                part: target.closest('[data-content]')?.getAttribute('data-content') ?? null,
              })
            },
            { capture: true },
          )
      })
      const nav = new URL(url)
      nav.search = new URLSearchParams({ mode, overlap: depth, engine, register, check: 'overlap' }).toString()
      await page.goto(nav.href, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(
        (needsScene) =>
          window.layoutTest?.original('mark', 'button') &&
          window.layoutTest.original('waveform', 'button') &&
          (!needsScene || ['mark', 'waveform'].every((part) => window.layoutTest.diagnostics().accepted.includes(part))),
        { timeout: 26000 },
        mode !== 'native',
      )
      assert.equal(await page.evaluate(() => window.layoutTest.result.engine), engine)
      const checks = []
      for (const width of [1280, 1200, 1024, 760]) {
        await page.setViewport({ width, height: 820, deviceScaleFactor: 2 })
        await page.evaluate(() => window.layoutTest.controlPoint('mark', 'button'))
        await page.mouse.move(0, 0)
        assert.ok(await page.evaluate(() => window.layoutTest.settle()), 'The layout did not settle at width ' + width)
        const readBox = (e) => {
          const b = e.getBoundingClientRect()
          return { x: b.x, y: b.y, w: b.width, h: b.height }
        }
        const mark = await page.$eval('[data-part=mark]', readBox)
        const waveform = await page.$eval('[data-part=waveform]', readBox)
        for (const [part, u, v, box] of [
          ['mark', 0.2, 0.5, mark],
          ['mark', 0.5, 0.5, mark],
          ['mark', 0.8, 0.5, mark],
          ['waveform', 0.5, 0.2, waveform],
        ]) {
          const x = box.x + u * box.w
          const y = box.y + v * box.h
          assert.ok(x > waveform.x && x < waveform.x + waveform.w && y > waveform.y && y < waveform.y + waveform.h)
          if (part === 'waveform') {
            assert.ok(x < mark.x || x > mark.x + mark.w || y < mark.y || y > mark.y + mark.h)
          }
          const before = await page.evaluate(() => {
            window.layoutEvents = []
            const { marks, previews } = window.layoutTest.diagnostics()
            return { marks, previews }
          })
          await page.mouse.click(x, y)
          const observed = await page.evaluate(() => {
            const { marks, previews } = window.layoutTest.diagnostics()
            return { marks, previews, events: window.layoutEvents }
          })
          const marks = observed.marks - before.marks
          const previews = observed.previews - before.previews
          const delivered = part === 'mark' ? marks === 1 && previews === 0 : marks === 0 && previews === 1
          checks.push({ width, part, x, y, box, marks, previews, delivered, events: observed.events })
        }
      }
      result.push({ mode, engine, depth, register, checks })
      writeFileSync(output, JSON.stringify(result, null, 2))
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
for (const item of result)
  console.log(
    JSON.stringify({
      mode: item.mode,
      depth: item.depth,
      register: item.register,
      engine: item.engine,
      correct: item.checks.filter((c) => c.delivered).length,
      total: item.checks.length,
      wrong: item.checks
        .filter((c) => !c.delivered)
        .map((c) => ({
          width: c.width,
          part: c.part,
          x: c.x,
          y: c.y,
          targets: c.events.filter((e) => !e.trusted && e.part).map((e) => e.part),
        })),
    }),
  )
const missed = result.reduce((count, item) => count + item.checks.filter((check) => !check.delivered).length, 0)
assert.equal(missed, 0, 'Some clicks reached the wrong control. See the saved event traces.')
