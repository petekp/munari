// State reveal — real native reference pixels distinguish a held state from early HTML updates.
// A controlled animation clock isolates ordering; it does not measure input latency.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { HTML_IN_CANVAS_ENGINE, SNAPDOM_ENGINE } from '../captureEngineNames.ts'
import { requireChrome } from '../findChrome.mjs'
import { waitForWaveCanvas } from './waveCanvas.mjs'

const output = path.resolve(process.env.WAVE_OUTPUT ?? 'instruments/distortion-wave/out')
await mkdir(output, { recursive: true })
const modes = process.argv.slice(2)
const results = []
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))

async function difference(page, actual, expected, clip) {
  return page.evaluate(async (a, b, region) => {
    const decode = async value => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${value}`)).blob())
      const canvas = new OffscreenCanvas(image.width, image.height)
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0)
      return context.getImageData(Math.round(region.x * 2), Math.round(region.y * 2), Math.round(region.width * 2), Math.round(region.height * 2)).data
    }
    const [left, right] = await Promise.all([decode(a), decode(b)])
    if (left.length !== right.length) throw new Error('Reference dimensions changed')
    let changed = 0
    let squared = 0
    for (let i = 0; i < left.length; i += 4) {
      for (let channel = 0; channel < 3; channel++) squared += (left[i + channel] - right[i + channel]) ** 2
      if (Math.max(...[0, 1, 2, 3].map(channel => Math.abs(left[i + channel] - right[i + channel]))) > 20) changed++
    }
    return { changed, meanSquared: squared / (left.length / 4 * 3) }
  }, Buffer.from(actual).toString('base64'), Buffer.from(expected).toString('base64'), clip)
}

async function reveal(browser, mode, name) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('404 (Not Found)')) errors.push(message.text()) })
  try {
    await page.setViewport({ width: 895, height: 774, deviceScaleFactor: 2 })
    const url = new URL(process.env.WAVE_URL ?? 'http://127.0.0.1:5188/')
    url.search = new URLSearchParams({ scene: 'distortion-wave', framed: '' })
    if (mode === 'snapdom') url.searchParams.set('capture', 'snapdom')
    await page.goto(url.href, { waitUntil: 'networkidle0' })
    await waitForWaveCanvas(page)
    assert.equal(await page.evaluate(() => window.__munari.engine()), mode === 'native' ? HTML_IN_CANVAS_ENGINE : SNAPDOM_ENGINE)
    await page.select('select:not(.wave-overlay *)', '3600')
    await page.hover('.wave-swatch:first-child:not(.wave-overlay *)')
    await page.evaluate(() => {
      const base = performance.now()
      window.waveClock = { base, now: base }
      Object.defineProperty(performance, 'now', { configurable: true, value: () => window.waveClock.now })
    })
    const clip = await page.$eval(name === 'checklist' || name === 'join' ? '.wave-checklist:not(.wave-overlay *)' : '.wave-color-player:not(.wave-overlay *)', element => {
      const r = element.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    })
    const shot = () => page.screenshot()
    const native = async () => {
      await page.$eval('.wave-overlay', element => { element.style.visibility = 'hidden' })
      const image = await shot()
      await page.$eval('.wave-overlay', element => { element.style.visibility = '' })
      return image
    }
    const choose = async color => {
      await page.click(`[aria-label="${color}"]:not(.wave-overlay *)`)
      await page.waitForFunction(expected => document.querySelector('.wave-color-name:not(.wave-overlay *)').textContent === expected, {}, color)
      await settle(page)
    }
    const check = async index => {
      await page.click(`.wave-check-row:nth-of-type(${index + 1}):not(.wave-overlay *)`)
      await page.waitForFunction(i => document.querySelectorAll('.wave-check-row:not(.wave-overlay *)')[i].dataset.checked === 'true', {}, index)
      await settle(page)
    }
    const theme = async () => {
      await page.click('.wave-theme:not(.wave-overlay *)')
      await page.waitForFunction(() => document.querySelector('.wave-page').dataset.theme === 'light')
      await settle(page)
    }
    const initial = await native()
    let expected = initial
    let intermediate = initial
    const advance = async ms => {
      await page.evaluate(step => { window.waveClock.now += step }, ms)
      await settle(page)
    }
    const recordCommits = () => page.evaluate(() => {
      window.waveCommits = []
      const name = document.querySelector('.wave-color-name:not(.wave-overlay *)')
      new MutationObserver(() => window.waveCommits.push(name.textContent)).observe(name, {childList:true,subtree:true,characterData:true})
    })
    const clickApplied = color => page.evaluate(async label => {
      document.querySelector(`[aria-label="${label}"]:not(.wave-overlay *)`).click()
      const channel = new MessageChannel()
      await new Promise(resolve => { channel.port1.onmessage = resolve; channel.port2.postMessage(0) })
      return window.waveCommits.at(-1) === label
    }, color)
    const snapshotCount = () => page.evaluate(() => document.querySelectorAll('[data-wave-snapshot]').length)
    if (name === 'overflow') {
      const sequence = ['Lagoon','Papaya','Silver','Lagoon','Papaya','Silver','Lagoon','Papaya','Lagoon','Silver']
      await recordCommits()
      for (const [index, color] of sequence.slice(0, 8).entries()) {
        await page.evaluate(label => document.querySelector(`[aria-label="${label}"]:not(.wave-overlay *)`).click(), color)
        await page.waitForFunction(count => window.waveCommits.length === count, {}, index + 1)
        await settle(page)
        // Past the buildup, so the next click starts its own wave instead of joining this one.
        await advance(300)
      }
      await page.evaluate(() => { window.waveHeldSnapshots = [...document.querySelectorAll('[data-wave-snapshot]')] })
      for (const color of sequence.slice(8)) {
        assert(await clickApplied(color), `overflow: ${color} must apply at once when every wave slot is taken`)
      }
      await settle(page)
      const unchanged = await page.evaluate(() => {
        const current = [...document.querySelectorAll('[data-wave-snapshot]')]
        return current.length === window.waveHeldSnapshots.length && current.every(element => window.waveHeldSnapshots.includes(element))
      })
      assert(unchanged, 'overflow: a click at the cap must neither start a wave nor end a running one')
      const commits = await page.evaluate(() => window.waveCommits)
      assert.deepEqual(commits, sequence, 'overflow: every update must apply once, in click order')
      await advance(20000)
      await page.waitForFunction(() => !document.querySelector('[data-munari-parked]'))
      const finalMismatch = await difference(page, await shot(), await native(), clip)
      assert.equal(finalMismatch.changed, 0, 'overflow: settled pixels must match the latest native state')
      assert.deepEqual(errors, [])
      return { mode, name, commits, errors, finalMismatch }
    } else if (name === 'join') {
      const row = index => `.wave-check-row:nth-of-type(${index + 1}):not(.wave-overlay *)`
      const toggle = (index, times) => page.evaluate((selector, count) => {
        for (let i = 0; i < count; i++) document.querySelector(`${selector} input`).click()
      }, row(index), times)
      const until = (index, value) => page.waitForFunction((selector, expected) => document.querySelector(selector).dataset.checked === expected, {}, row(index), value)
      await toggle(1, 1)
      await until(1, 'true')
      await settle(page)
      const oneWave = await snapshotCount()
      assert(oneWave > 0, 'join: a checklist row must start a wave')
      await advance(20000)
      await page.waitForFunction(() => !document.querySelector('[data-wave-snapshot]'))
      await toggle(0, 3)
      await until(0, 'true')
      await settle(page)
      assert.equal(await snapshotCount(), oneWave, 'join: clicks before the wave launches must share one wave')
      const applied = await page.evaluate(async selector => {
        document.querySelector(`${selector} input`).click()
        const channel = new MessageChannel()
        await new Promise(resolve => { channel.port1.onmessage = resolve; channel.port2.postMessage(0) })
        return document.querySelector(selector).dataset.checked === 'false'
      }, row(0))
      assert(applied, 'join: a click after the wave commits must apply at once')
      await settle(page)
      assert.equal(await snapshotCount(), oneWave, 'join: a click before launch must not start a second wave')
      await advance(20000)
      await page.waitForFunction(() => !document.querySelector('[data-munari-parked]'))
      const finalMismatch = await difference(page, await shot(), await native(), clip)
      assert.equal(finalMismatch.changed, 0, 'join: settled pixels must match the latest native state')
      assert.deepEqual(errors, [])
      return { mode, name, oneWave, errors, finalMismatch }
    } else if (name === 'checklist') {
      await check(0)
      intermediate = await native()
      await check(1)
    } else if (name === 'theme-first') {
      await theme()
      await choose('Lagoon')
    } else {
      await choose('Lagoon')
      intermediate = await native()
      // Past the buildup, so the second click starts its own wave instead of joining the first.
      if (name === 'held') await advance(300)
      if (name === 'spaced') {
        await page.evaluate(() => { window.waveClock.now = window.waveClock.base + 1000 })
        await settle(page)
        expected = await native()
      }
      if (name === 'theme-second') await theme()
      else if (name === 'other-control') {
        await page.click('.wave-like:not(.wave-overlay *)')
        await page.waitForFunction(() => document.querySelector('.wave-like:not(.wave-overlay *)').getAttribute('aria-pressed') === 'true')
        await settle(page)
      } else await choose('Papaya')
    }
    await settle(page)
    const held = await shot()
    const latest = await native()
    const heldMismatch = await difference(page, held, expected, clip)
    const intermediateDistance = await difference(page, held, intermediate, clip)
    const latestDistance = await difference(page, held, latest, clip)
    const hiddenMismatch = await difference(page, latest, expected, clip)
    await writeFile(path.join(output, `${mode}-${name}-held.png`), held)
    await writeFile(path.join(output, `${mode}-${name}-expected.png`), expected)
    await writeFile(path.join(output, `${mode}-${name}-latest.png`), latest)
    const result = { mode, name, heldMismatch, intermediateDistance, latestDistance, hiddenMismatch, errors }
    await writeFile(path.join(output, `${mode}-${name}.json`), JSON.stringify(result, null, 2))
    assert(heldMismatch.meanSquared < latestDistance.meanSquared, `${name}: the outgoing state must stay visible before its wave passes`)
    if (name === 'held' || name === 'checklist') assert(heldMismatch.meanSquared < intermediateDistance.meanSquared, 'The older mask must remain above the next outgoing state')
    assert(hiddenMismatch.changed > 100, `${name}: hiding the masks must expose a different state`)
    await page.evaluate(() => { window.waveClock.now = window.waveClock.base + 20000 })
    await settle(page)
    const finalMismatch = await difference(page, await shot(), await native(), clip)
    assert.equal(finalMismatch.changed, 0, `${name}: settled pixels must match the latest native state`)
    await page.waitForFunction(() => document.querySelectorAll('[data-munari-parked]').length === 0)
    assert.deepEqual(errors, [])
    return { ...result, finalMismatch }
  } finally { await page.close() }
}

const cases = ['held', 'spaced', 'other-control', 'theme-first', 'theme-second', 'checklist', 'join', 'overflow']
const selectedCases = process.env.WAVE_CASES?.split(',') ?? cases
for (const name of selectedCases) assert(cases.includes(name), `Unknown wave reveal case: ${name}`)

for (const mode of modes.length ? modes : ['native', 'snapdom']) {
  assert(['native', 'snapdom'].includes(mode))
  const args = [...WEBGPU_CHROME_ARGS]
  if (mode === 'native') args.push('--enable-features=CanvasDrawElement')
  const browser = await puppeteer.launch({ executablePath: requireChrome(), headless: true, args })
  try {
    for (const name of selectedCases) {
      const result = await reveal(browser, mode, name)
      results.push(result)
      console.log(JSON.stringify(result))
    }
  } finally { await browser.close() }
}
await writeFile(path.join(output, 'reveal-results.json'), JSON.stringify(results, null, 2))
