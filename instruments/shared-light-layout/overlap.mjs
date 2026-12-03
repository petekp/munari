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
    for (const [mode, depth] of [
      ['native', 'flat'],
      ['glass', 'flat'],
      ['glass', 'raised'],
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
      nav.search = new URLSearchParams({ mode, overlap: depth, engine }).toString()
      await page.goto(nav.href, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(
        (en) =>
          window.layoutTest?.original('mark', 'button') &&
          (en === 'native' || window.layoutTest.diagnostics().accepted.includes('mark')),
        { timeout: 26000 },
        mode,
      )
      const checks = []
      for (const width of [1280, 1200, 1024, 760]) {
        await page.setViewport({ width, height: 820, deviceScaleFactor: 2 })
        await page.evaluate(() => window.layoutTest.controlPoint('mark', 'button'))
        await page.mouse.move(0, 0)
        await page.evaluate(() => window.layoutTest.settle())
        const box = await page.$eval('[data-part=mark]', (e) => {
          const b = e.getBoundingClientRect()
          return { x: b.x, y: b.y, w: b.width, h: b.height }
        })
        for (const u of [0.2, 0.5, 0.8]) {
          const before = await page.evaluate(() => {
            window.layoutEvents = []
            return window.layoutTest.diagnostics().marks
          })
          await page.mouse.click(box.x + u * box.w, box.y + 0.5 * box.h)
          const observed = await page.evaluate(() => ({
            marks: window.layoutTest.diagnostics().marks,
            events: window.layoutEvents,
          }))
          checks.push({ width, u, box, delivered: observed.marks - before === 1, events: observed.events })
        }
      }
      result.push({ mode, engine, depth, checks })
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
      engine: item.engine,
      correct: item.checks.filter((c) => c.delivered).length,
      total: item.checks.length,
      wrong: item.checks
        .filter((c) => !c.delivered)
        .map((c) => ({
          width: c.width,
          u: c.u,
          targets: c.events.filter((e) => !e.trusted && e.part).map((e) => e.part),
        })),
    }),
  )
const missed = result.reduce((count, item) => count + item.checks.filter((check) => !check.delivered).length, 0)
assert.equal(missed, 0, 'Some clicks inside the drawn button did not activate it; see the saved event traces')
