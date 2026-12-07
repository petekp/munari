// Lift re-cut probe — counts, per lift and landing of the handoff fixture,
// how often the capture store changed size and how many paints it took.
//
// The fault: on a root lift at device scale 2 in the offset-half layout, the
// page's raster proposal cut a 376-row store to 375 rows, and the scene's
// first LOD proposal cut it back to 376 a frame later: two re-cuts and two
// paints for a store that ended where it started (capture-fidelity,
// 2026-12-06).
//
// The law it checks: a handoff whose store ends at the size it started with
// changes the store's size zero times. Each row prints the store heights in
// order and the paint count. Store sizes come from the capture canvas, so
// snapDOM rows (no capture canvas in the document) report paints only and
// are not judged. Only the root entry proposes rasters; /gpu sizes its
// capture from the content's ResizeObserver entry and is not driven here.
//
//   LIFT_RECUTS_THROTTLE  CDP CPU throttling rate; omitted: 1
//   LIFT_RECUTS_ONLY      regex over row names, such as root/offset-half

import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { handoffFixturePlugin } from '../handoff-fidelity/fixturePlugin.mjs'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const throttle = Number(process.env.LIFT_RECUTS_THROTTLE ?? 1)
const only = new RegExp(process.env.LIFT_RECUTS_ONLY ?? '.')
const layouts = { whole: { left: '1', top: '1' }, 'offset-quarter': { top: '0.25' }, 'offset-half': { top: '0.5', note: '18.5px' } }
// Past the capture's settle re-cut (SETTLE_MS, 100 ms) and the scene's first
// LOD steps, so every re-cut a handoff causes lands inside its window.
const WINDOW_MS = 600

const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 }, plugins: [handoffFixturePlugin] })
await server.listen()
const base = server.resolvedUrls.local[0]

// What each step sets up before its lift, as gate:handoff-fidelity does. A
// focus or a selection lifts the live node through the page's ride.
const steps = {
  plain: () => {},
  focus: () => document.getElementById('email')?.focus({ focusVisible: true }),
  selection: () => {
    const text = document.getElementById('note')?.firstChild
    if (!text) throw new Error('The fixture has no #note text')
    getSelection()?.setBaseAndExtent(text, 30, text, 4)
  },
}

async function handoff(page, inScene) {
  return page.evaluate((inScene, windowMs) => new Promise((resolve) => {
    const heights = []
    // The fixture holds one Surface, so its capture canvas is the page's only
    // canvas that three.js did not create.
    const capture = () => document.querySelector('canvas:not([data-engine])')
    // Per source, so a source disposed at landing does not count as negative paints.
    const ledger = new Map()
    const readPaints = () => { for (const source of window.__liftRecutsPaints()) { const seen = ledger.get(source.label) ?? { first: source.paints, last: source.paints }; seen.last = source.paints; ledger.set(source.label, seen) } }
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.target === capture() && record.attributeName === 'height') heights.push(record.target.height)
      }
    })
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['width', 'height'] })
    const start = capture()?.height ?? null
    readPaints()
    const want = inScene ? 'scene' : 'page'
    window.handoffFixture.request(inScene)
    const began = performance.now()
    const wait = () => {
      const arrived = window.handoffFixture.presentations.at(-1) === want
      readPaints()
      if (!arrived || performance.now() - began < windowMs) return requestAnimationFrame(wait)
      observer.disconnect()
      const paints = [...ledger.values()].reduce((sum, seen) => sum + seen.last - seen.first, 0)
      resolve({ arrived, start, end: capture()?.height ?? null, heights, paints })
    }
    requestAnimationFrame(wait)
  }), inScene, WINDOW_MS)
}

const rows = []
for (const dpr of [1, 2]) {
  const browser = await puppeteer.launch({ executablePath: requireChrome(), headless: true, defaultViewport: null, args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--force-device-scale-factor=' + dpr, '--window-size=800,600', '--hide-scrollbars'] })
  try {
    for (const entry of ['root']) for (const engine of ['native', 'snapdom']) for (const [layout, query] of Object.entries(layouts)) for (const [step, prepare] of Object.entries(steps)) {
      const name = `${entry}/${layout} ${engine} dpr${dpr} ${step}`
      if (!only.test(name)) continue
      const page = await browser.newPage()
      const url = new URL('/__handoff-fidelity.html', base)
      url.search = new URLSearchParams({ entry, ...query }).toString()
      if (engine === 'snapdom') url.searchParams.set('engine', engine)
      await page.goto(url.href, { waitUntil: 'load' })
      await page.waitForFunction(() => Array.isArray(window.handoffFixture?.presentations), { timeout: 60000 })
      await page.evaluate(async () => {
        // The kernel module the fixture loaded, so its registry is the one read.
        const url = performance.getEntriesByType('resource').map(entry => entry.name).find(name => name.includes('paint/paintStats'))
        if (!url) throw new Error('The page loaded no paintStats module')
        window.__liftRecutsPaints = (await import(url)).paintStats
      })
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)))
      if (throttle > 1) await (await page.createCDPSession()).send('Emulation.setCPUThrottlingRate', { rate: throttle })
      await page.evaluate(prepare)
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)))
      for (const [direction, inScene] of [['lift', true], ['landing', false]]) {
        const result = await handoff(page, inScene)
        const judged = engine === 'native' && result.start !== null
        const wasted = judged && result.end === result.start && result.heights.length > 0
        rows.push({ name, direction, ...result, judged, wasted })
        console.log(`${wasted ? 'FAIL' : judged ? 'pass' : 'info'} ${name} ${direction}: store ${result.start} -> [${result.heights.join(', ')}] -> ${result.end}, ${result.paints} paints${result.arrived ? '' : ', never arrived'}`)
      }
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
await server.close()

const failing = rows.filter(row => row.wasted || !row.arrived)
console.log(`[lift-recuts] ${failing.length} of ${rows.filter(row => row.judged).length} judged handoffs re-cut a store that ended at its starting size or never arrived`)
process.exitCode = failing.length ? 1 : 0
