import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'
import { requireChrome } from '../findChrome.mjs'
import { decodePng } from '../quality/png.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { patchError } from './lightResponse.ts'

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
  const geometry = await page.evaluate(() => window.layoutTest.visibleParts())
  const state = await page.evaluate(() => {
    const view = document.getElementById('studio-scroll')
    const canvas = view.querySelector(':scope > div > canvas') ?? view.parentElement.querySelector(':scope > canvas')
    const { host, sources, accepted, lost, errors } = window.layoutTest.diagnostics()
    return {
      engine: window.layoutTest.result.engine, top: view.scrollTop, anchor: canvas.style.transform,
      draws: host.renderCount, paints: sources.reduce((n, s) => n + s.paints, 0),
      accepted, errors: [...errors, ...lost],
    }
  })
  assert.equal(state.engine, engine)
  assert.deepEqual(state.errors, [])
  assert.ok(geometry.length > 0 && geometry.every(row => state.accepted.includes(row.id)), 'Missing presented material')
  const image = decodePng(Buffer.from(await page.screenshot({ type: 'png', captureBeyondViewport: false })))
  assert.deepEqual([image.width, image.height], [402, 654])
  const rows = geometry.map(row => {
    const patch = []
    for (const offset of [4, 6, 8]) {
      for (let i = 1; i <= 12; i++) {
        const x = Math.round(row.x + row.w * i / 14)
        const y = Math.round(row.y + offset)
        const index = 4 * (y * image.width + x)
        patch.push(Array.from(image.data.subarray(index, index + 4)))
      }
    }
    return { ...row, patch }
  })
  return { ...state, rows }
}

async function freshDraw(page) {
  await page.evaluate(() => window.layoutTest.setLight(0.18, 0.22))
  await settled(page)
}

function differences(previous, natural, fresh, repeat) {
  const geometry = image => image.rows.map(({ id, x, y, w, h }) => [id, x, y, w, h])
  assert.deepEqual(geometry(natural), geometry(fresh), 'Geometry changed during the reference draw')
  assert.deepEqual(geometry(repeat), geometry(fresh))
  assert.equal(natural.top, fresh.top)
  assert.equal(repeat.top, fresh.top)
  assert.equal(natural.anchor, previous.anchor, 'Scroll crossed a reanchor boundary')
  assert.equal(fresh.anchor, natural.anchor)
  assert.ok(fresh.draws > natural.draws, 'Reference was not redrawn')
  return fresh.rows.map((row, i) => {
    const old = previous.rows.find(item => item.id === row.id)
    const error = patchError(natural.rows[i].patch, row.patch)
    const noise = patchError(repeat.rows[i].patch, row.patch)
    assert.notEqual(error, null)
    assert.notEqual(noise, null)
    return { id: row.id, error, noise, referenceChange: old ? patchError(old.patch, row.patch) : null }
  })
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
