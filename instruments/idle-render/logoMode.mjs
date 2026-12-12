// Logo mode — what the page slot's device-grid hook (surfacePageSlotDeviceGrid.ts)
// costs on the logo page, whose carried motion writes twelve ancestor styles
// on every frame and so wakes the hook's style observer on every frame.
//
// Each round loads `?scene=logo&framed` (the demo without the site shell) once with the hook and once without
// (`grid=off`, sourcePatches.mjs), in alternating order, each in a new browser
// context, with the word on the page and in the scene. The served copy also
// times every read the hook makes (`__idleGridReads`), so a load with the hook
// reports its reads per second and the main-thread time inside them directly.
// The task time difference between the two loads is the hook's whole cost,
// including the style and layout its reads force earlier in the frame.

import { labRoot, ROUNDS, SETTLE_MS, WINDOW_MS, HEADLESS, sleep } from './probeConfig.mjs'
import { transformed, startServer } from './idleModeTransform.mjs'
import { readAll, launch, pageInit, mainThread } from './pageProbe.mjs'

const gridReads = (page) => page.evaluate(() => ({ ...(globalThis.__idleGridReads ?? { calls: 0, ms: 0 }) }))

export async function logoMode() {
  const { server, url } = await startServer(labRoot)
  const browser = await launch()
  const rows = []
  try {
    for (let round = 0; round < ROUNDS; round++) {
      for (const view of ['page', 'scene']) {
        for (const grid of round % 2 === 0 ? ['on', 'off'] : ['off', 'on']) {
          const context = await browser.createBrowserContext()
          const config = { round, view, grid }
          try {
            const page = await context.newPage()
            const errors = []
            page.on('pageerror', (error) => errors.push(String(error)))
            page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
            config.errors = errors
            await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 })
            await page.evaluateOnNewDocument(pageInit, 'authored', false)
            // The hook reads this when each page slot mounts, so it is set before the page's scripts run.
            await page.evaluateOnNewDocument((value) => { globalThis.__idleRenderGrid = value }, grid)
            await page.goto(url + '/?scene=logo&framed', { waitUntil: 'load', timeout: 60_000 })
            await page.waitForFunction(() => document.querySelector('.logo-word') && document.fonts.status === 'loaded', { timeout: 20_000 })
            // The renderer buttons sit in the tuning panel, which opens closed. Every load
            // opens it, so the panel costs each grid setting the same.
            await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Tweaks')?.click())
            await page.waitForSelector('[data-renderer="gl"]', { timeout: 20_000 })
            if (view === 'scene') await page.click('[data-renderer="gl"]')
            const session = await page.createCDPSession()
            await session.send('Performance.enable')
            await sleep(SETTLE_MS)
            const before = { idle: await readAll(page), main: await mainThread(session), reads: await gridReads(page), at: performance.now() }
            await sleep(WINDOW_MS)
            const after = { idle: await readAll(page), main: await mainThread(session), reads: await gridReads(page), at: performance.now() }
            const seconds = (after.at - before.at) / 1000
            const perSecond = (value) => value / seconds
            const row = {
              ...config,
              phase: await page.$eval('.logo-word', (el) => el.dataset.phase),
              rafPerSecond: perSecond(after.idle.rafCallbacks - before.idle.rafCallbacks),
              gridReadsPerSecond: perSecond(after.reads.calls - before.reads.calls),
              gridReadMsPerSecond: perSecond(after.reads.ms - before.reads.ms),
              mainTaskMsPerSecond: perSecond(after.main.task - before.main.task) * 1000,
              scriptMsPerSecond: perSecond(after.main.script - before.main.script) * 1000,
              styleMsPerSecond: perSecond(after.main.style - before.main.style) * 1000,
              layoutMsPerSecond: perSecond(after.main.layout - before.main.layout) * 1000,
              errors,
            }
            rows.push(row)
            console.log([round, view, 'grid=' + grid, 'phase=' + row.phase, row.rafPerSecond.toFixed(1) + ' raf/s', row.gridReadsPerSecond.toFixed(1) + ' reads/s', row.gridReadMsPerSecond.toFixed(2) + ' read ms/s', row.mainTaskMsPerSecond.toFixed(2) + ' main ms/s', row.scriptMsPerSecond.toFixed(2) + ' script ms/s', row.styleMsPerSecond.toFixed(2) + ' style ms/s', row.layoutMsPerSecond.toFixed(2) + ' layout ms/s', errors.length ? 'errors=' + errors.length : ''].join('  '))
          } catch (error) {
            const pages = await context.pages()
            const shown = pages.length ? await pages[0].evaluate(() => location.href + ' | ' + document.body.innerText.slice(0, 400)).catch(String) : 'no page'
            rows.push({ ...config, failed: String(error), shown })
            console.log(JSON.stringify({ ...config, shown }) + ' FAILED ' + error)
          } finally {
            await context.close()
          }
        }
      }
    }
    return { chrome: await browser.version(), headless: HEADLESS, transformed, rows }
  } finally {
    await browser.close()
    await server.close()
  }
}
