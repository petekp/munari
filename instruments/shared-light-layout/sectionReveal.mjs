// Visible section admission — hold the editor's glass shader while the Takes group becomes usable.
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer-core'
import { requireChrome } from '../findChrome.mjs'
import { decodePng } from '../quality/png.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const [origin, engine = 'snapdom'] = process.argv.slice(2)
assert.ok(origin, 'Pass the running shared-light-layout origin and an optional capture engine')
assert.ok(['snapdom', 'html-in-canvas'].includes(engine))
const browser = await puppeteer.launch({
  executablePath: requireChrome(), headless: true,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement'],
})

async function pixels(page, box) {
  const bytes = await page.screenshot({ clip: box, captureBeyondViewport: false })
  return decodePng(Buffer.from(bytes)).data
}

async function check(grouped) {
  const page = await browser.newPage()
  const held = new Set()
  let waiting = true
  try {
    await page.setViewport({ width: 1280, height: 740, deviceScaleFactor: 1 })
    await page.setRequestInterception(true)
    page.on('request', request => {
      const module = new URL(request.url()).pathname.split('/').pop()
      if (waiting && module?.startsWith('finishTransmissive.gen-')) held.add(request)
      else void request.continue()
    })
    const url = new URL(origin)
    url.search = new URLSearchParams({ mode: 'glass', engine, reveal: grouped ? 'sections' : 'individual' })
    await page.goto(url.href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => window.layoutTest?.diagnostics().accepted.includes('take-1'))
    assert.equal(await page.evaluate(() => window.layoutTest.result.engine), engine)
    assert.ok(held.size, 'The glass shader must still be withheld')
    const accepted = await page.evaluate(() => window.layoutTest.diagnostics().accepted)
    assert.equal(accepted.includes('mark'), false)
    assert.equal(accepted.includes('waveform'), !grouped)

    const take = await page.evaluate(() => window.layoutTest.controlPoint('take-2', 'button'))
    await page.mouse.click(take.x, take.y)
    assert.equal(await page.evaluate(() => window.layoutTest.original('take-2', 'button').getAttribute('aria-pressed')), 'true')

    const box = await page.$eval('[data-part="waveform"]', el => {
      const r = el.getBoundingClientRect()
      return { x: Math.round(r.left + 20), y: Math.round(r.top + 20), width: 32, height: 12 }
    })
    const pending = await pixels(page, box)
    await page.$eval('#studio-scroll', el => { el.style.opacity = '0' })
    const background = await pixels(page, box)
    await page.$eval('#studio-scroll', el => { el.style.opacity = '' })
    assert.equal(Buffer.from(pending).equals(background), grouped, 'A ready editor Surface must wait with its group')

    waiting = false
    await Promise.all([...held].map(request => request.continue()))
    await page.waitForFunction(() => {
      const accepted = window.layoutTest.diagnostics().accepted
      return accepted.includes('waveform') && accepted.includes('mark')
    })
    assert.equal(Buffer.from(await pixels(page, box)).equals(background), false)
    console.log(engine, grouped ? 'sections' : 'individual', 'verified')
  } finally {
    await page.close()
  }
}

try {
  await check(false)
  await check(true)
} finally {
  await browser.close()
}
