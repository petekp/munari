// Placeholder rebuild probe — the main-thread time and allocation the root
// entry's page copies cost while a live Surface's content keeps changing.
//
// Each change to a root Surface's live content rebuilds a copy of it:
// snapshotPageContent clones and keys the content while the page holds it,
// and placeholderCopy clones it while the scene holds it. The gallery cards
// carry a tenth-second clock, so each card is copied about ten times a second
// (handoff-fidelity diagnosis, 2026-12-07).
//
// It records, on the gallery at device scale 1, the page holding the cards for
// a few seconds and then a series of crossings. It then scrolls Cutaway's spec
// sheet every frame while the scene holds it; the sheet writes its depth
// readout and asks for a refresh as it scrolls. For each phase it prints copies
// per second, main-thread ms per second under snapshotPageContent (which
// placeholderCopy calls), sampled KB allocated per second under it, and the
// page's busy main-thread ms per second for scale. Time comes from the CDP CPU
// profiler: work a rebuild causes later, such as the capture of the changed
// copy, is not under these frames. Allocation comes from the V8 sampling heap
// profiler, which sees JavaScript heap objects such as the key string, not the
// DOM nodes the clone creates. It measures; it does not judge.
//
//   PLACEHOLDER_REBUILD_ENGINE  native or snapdom; omitted: native
//   PLACEHOLDER_REBUILD_FAULT=1 serves a placeholderCopy that copies the
//                               content nine more times, which the time must show

import path from 'node:path'
import { createServer } from 'vite'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { sourcePatches } from './sourcePatches.mjs'
import { busyTime, bytesUnder, timeUnder } from './profileCost.ts'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const engine = process.env.PLACEHOLDER_REBUILD_ENGINE ?? 'native'
const fault = process.env.PLACEHOLDER_REBUILD_FAULT === '1'
// The gallery's crossing runs about 1.9 s; each press is given the rest of a
// lift, a crossing and a landing before the next.
const CROSSING_MS = 2500
const CROSSINGS = 4
const PAGE_MS = 4000
const SCROLL_MS = 4000
// About one wheel notch per frame; the direction turns at either end.
const SCROLL_STEP_PX = 40
const rebuild = (name) => name === 'snapshotPageContent' || name === 'placeholderCopy'

const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 }, plugins: [sourcePatchPlugin('placeholder-rebuild', sourcePatches, () => ({ fault }))] })
await server.listen()
const base = server.resolvedUrls.local[0]
const browser = await launchChrome({ executablePath: requireChrome(), headless: true, defaultViewport: null, args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--force-device-scale-factor=1', '--window-size=1280,800', '--hide-scrollbars'] })
try {
  async function openScene(scene, readySelector) {
    const page = await browser.newPage()
    const url = new URL('/', base)
    url.search = `scene=${scene}&bare` + (engine === 'snapdom' ? '&capture=snapdom' : '')
    await page.goto(url.href, { waitUntil: 'load' })
    await page.waitForSelector(readySelector, { timeout: 60000 })
    await new Promise((resolve) => setTimeout(resolve, 3000))
    await page.evaluate(() => {
      window.__placeholderCopies = 0
      new MutationObserver((records) => {
        // A copy put in whole is an added node; a copy updated in place is a change inside the one that stays.
        const copies = new Set()
        for (const record of records) {
          for (const node of record.addedNodes) if (node instanceof HTMLElement && node.hasAttribute('data-munari-snapshot')) copies.add(node)
          const holder = record.target instanceof Element ? record.target : record.target.parentElement
          const kept = holder?.closest('[data-munari-snapshot]')
          if (kept) copies.add(kept)
        }
        window.__placeholderCopies += copies.size
      }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
    })
    const cdp = await page.createCDPSession()
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 100 })
    await cdp.send('HeapProfiler.enable')
    return { page, phase: (name, act) => phase(page, cdp, name, act) }
  }

  async function phase(page, cdp, name, act) {
    const copiesBefore = await page.evaluate(() => window.__placeholderCopies)
    await cdp.send('HeapProfiler.startSampling', { samplingInterval: 1024, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true })
    await cdp.send('Profiler.start')
    const started = performance.now()
    await act()
    const seconds = (performance.now() - started) / 1000
    const { profile } = await cdp.send('Profiler.stop')
    const { profile: heap } = await cdp.send('HeapProfiler.stopSampling')
    const copies = (await page.evaluate(() => window.__placeholderCopies)) - copiesBefore
    const row = {
      phase: name,
      seconds: Number(seconds.toFixed(2)),
      copiesPerSecond: Number((copies / seconds).toFixed(1)),
      rebuildMsPerSecond: Number((timeUnder(profile, rebuild) / seconds).toFixed(2)),
      rebuildKbPerSecond: Number((bytesUnder(heap.head, rebuild) / 1024 / seconds).toFixed(1)),
      busyMsPerSecond: Number((busyTime(profile) / seconds).toFixed(1)),
    }
    console.log(JSON.stringify(row))
    return row
  }

  const gallery = await openScene('gallery', 'button.gallery-cross')
  await gallery.phase('page holds', () => new Promise((resolve) => setTimeout(resolve, PAGE_MS)))
  await gallery.phase('crossings', async () => {
    for (let index = 0; index < CROSSINGS; index++) {
      await gallery.page.click('button.gallery-cross')
      await new Promise((resolve) => setTimeout(resolve, CROSSING_MS))
    }
  })
  await gallery.page.close()
  // The live sheet, wherever the engine docks it: a canvas for HTML-in-canvas,
  // a div for snapDOM. Copies drop data-api-live.
  const liveSheet = '[data-api-live] .cw-scroller'
  const cutaway = await openScene('cutaway-prototype', liveSheet)
  await cutaway.phase('scene holds, scrolling', () => cutaway.page.evaluate(({ ms, step, selector }) => new Promise((resolve) => {
    const scroller = document.querySelector(selector)
    if (!(scroller instanceof HTMLElement)) throw new Error('Cutaway rendered no spec sheet scroller inside its canvas')
    const end = performance.now() + ms
    let direction = 1
    const tick = () => {
      if (performance.now() >= end) { resolve(); return }
      const before = scroller.scrollTop
      scroller.scrollTop = before + direction * step
      if (scroller.scrollTop === before) direction = -direction
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }), { ms: SCROLL_MS, step: SCROLL_STEP_PX, selector: liveSheet }))
  console.log(`[placeholder-rebuild] ${engine}${fault ? ', fault: nine extra copies per placeholder' : ''}`)
} finally {
  await browser.close()
  await server.close()
}
