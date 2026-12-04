import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { requireChrome } from '../findChrome.mjs'
import { decodePng } from '../quality/png.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { compareScrollPatches, sampleBodyPatch } from './lightResponse.ts'

const [origin, output, engine = 'snapdom'] = process.argv.slice(2)
assert.ok(origin && output && ['snapdom', 'html-in-canvas'].includes(engine), 'Pass the origin, result file and capture engine')
const browser = await puppeteer.launch({
  executablePath: requireChrome(),
  headless: true,
  args: [...WEBGPU_CHROME_ARGS, (engine === 'snapdom' ? '--disable-features=' : '--enable-features=') + 'CanvasDrawElement'],
})

async function settled(page) {
  assert.equal(await page.evaluate(() => window.layoutTest.settle()), true, 'Layout did not settle')
}

async function capture(page) {
  const { geometry, ...state } = await page.evaluate(() => {
    const view = document.getElementById('studio-scroll')
    const canvas = view.querySelector(':scope > div > canvas') ?? view.parentElement.querySelector(':scope > canvas')
    const { host, sources, accepted, lost, errors } = window.layoutTest.diagnostics()
    return {
      engine: window.layoutTest.result.engine, top: view.scrollTop, anchor: canvas.style.transform,
      draws: host.renderCount, paints: sources.reduce((n, s) => n + s.paints, 0),
      accepted, errors: [...errors, ...lost], geometry: window.layoutTest.visibleParts(),
    }
  })
  assert.equal(state.engine, engine)
  assert.deepEqual(state.errors, [])
  assert.ok(geometry.length > 0 && geometry.every(row => state.accepted.includes(row.id)), 'Missing presented material')
  const image = decodePng(Buffer.from(await page.screenshot({ type: 'png', captureBeyondViewport: false })))
  assert.deepEqual([image.width, image.height], [402, 654])
  const pixel = (x, y) => {
    const index = 4 * (Math.round(y) * image.width + Math.round(x))
    return Array.from(image.data.subarray(index, index + 4))
  }
  const rows = geometry.map(row => ({ ...row, patch: sampleBodyPatch(row, pixel) }))
  return { ...state, rows }
}

async function freshDraw(page) {
  await page.evaluate(() => {
    window.layoutTest.setLight(0.18, 0.22)
    window.layoutTest.requestFrame()
  })
  await settled(page)
}

function differences(previous, natural, fresh, repeat) {
  assert.equal(natural.rows.length, fresh.rows.length)
  assert.equal(repeat.rows.length, fresh.rows.length)
  assert.equal(natural.top, fresh.top)
  assert.equal(repeat.top, fresh.top)
  assert.equal(natural.anchor, previous.anchor, 'Scroll crossed a reanchor boundary')
  assert.equal(fresh.anchor, natural.anchor)
  assert.ok(fresh.draws > natural.draws, 'Reference was not redrawn')
  const old = new Map(previous.rows.map(row => [row.id, row]))
  return fresh.rows.map((row, i) => compareScrollPatches(old.get(row.id), natural.rows[i], row, repeat.rows[i]))
}

function distinctPositions(positions) {
  return positions.filter((top, i) => i === 0 || top !== positions[i - 1])
}

async function checkLayout(mode, stationary) {
  const page = await browser.newPage()
  try {
    await page.setViewport({ width: 402, height: 654, deviceScaleFactor: 1 })
    const url = new URL(origin)
    url.search = new URLSearchParams({ mode, engine, canvas: stationary ? 'stationary' : 'shared' })
    await page.goto(url.href, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => window.layoutTest?.diagnostics().accepted.includes('take-1'), { timeout: 30000 })
    await settled(page)
    const list = await page.$('#studio-scroll')
    assert.ok(list)
    await freshDraw(page)
    let previous = await capture(page)
    const stops = []
    for (const top of [64, 128, 64, 0]) {
      await list.evaluate((node, y) => { node.scrollTop = y }, top)
      await settled(page)
      const natural = await capture(page)
      assert.equal(natural.top, top)
      await freshDraw(page)
      const fresh = await capture(page)
      const repeat = await capture(page)
      stops.push({
        top, rows: differences(previous, natural, fresh, repeat),
        naturalDraws: natural.draws - previous.draws, sourcePaints: natural.paints - previous.paints,
      })
      previous = repeat
    }
    const timing = await page.evaluate(() => window.layoutTest.measureScroll())
    return { mode, stationary, timing, stops }
  } finally {
    await page.close()
  }
}

try {
  const layouts = []
  for (const [mode, stationary] of [['glass', false], ['glass', true], ['unlit', false]]) {
    layouts.push(await checkLayout(mode, stationary))
  }
  writeFileSync(output, JSON.stringify({ engine, layouts }, null, 2) + '\n')
  for (const { mode, stationary, timing, stops } of layouts) {
    const rows = stops.flatMap(s => s.rows)
    const maxError = Math.max(...rows.map(r => r.error - r.noise))
    const metal = rows.filter(row => row.id === 'take-4' && row.referenceChange !== null)
    assert.equal(metal.length, stops.length, 'The blue aluminum row must be visible at every stop')
    const metalResponse = Math.min(...metal.map(row => row.referenceChange - row.noise))
    const draws = stops.map(s => s.naturalDraws)
    console.log(JSON.stringify({ mode, stationary, maxError, metalResponse, draws }))
    assert.ok(maxError <= 1, 'Scrolling left stale lighting on a visible material')
    assert.ok(stops.every(s => s.sourcePaints === 0), 'Scrolling repainted the captured HTML')
    assert.equal(timing.work.paints, 0)
    assert.equal(timing.work.uploads, 0)
    assert.equal(timing.idle.draws, 0)
    assert.equal(timing.reanchored, false)
    assert.equal(Math.max(...timing.scrollTops), 128)
    assert.equal(timing.scrollTops.at(-1), 0)
    if (mode === 'glass') {
      assert.ok(metalResponse >= 1, 'The fresh aluminum reference did not respond to scrolling')
      const events = distinctPositions(timing.scrollTops)
      const rendered = distinctPositions(timing.drawTops)
      const first = events.indexOf(rendered[0])
      assert.ok(first === 0 || first === 1, 'The light missed the start of the scroll')
      assert.deepEqual(rendered, events.slice(first), 'Scroll lighting skipped positions during steady motion')
    } else {
      assert.ok(draws.every(n => n === 0) && timing.drawTops.length === 0, 'Scrolling redrew the unlit workspace inside a stable canvas window')
    }
  }
} finally {
  await browser.close()
}
