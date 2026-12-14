// Logo mode — what the page slot's device-grid hook (surfacePageSlotDeviceGrid.ts)
// costs on the logo page, whose carried motion writes twelve ancestor styles
// on every frame and so wakes the hook's style observer on every frame.
//
// Each round loads `?scene=logo&framed` (the demo without the site shell) once
// per variant, in an order rotated by round, each in a new browser context,
// with the word on the page and in the scene. A variant sets the served
// patches' switches (sourcePatches.mjs): `off` removes the hook, `old` reads
// every ancestor once per slot and has the logo write its ancestor styles
// while the scene presents, `shared` reads an ancestor shared by several
// slots once per pass, and `now` is the shipped code. The served copy
// also times every read the hook makes (`__idleGridReads`). Each variant's
// paired difference from `old` in the same round, with a 95% t interval over
// rounds, is the saving; the task time includes the style and layout the
// reads force earlier in the frame. The letters move only while the logo's
// rest clock is active (decisions.md #88), so a trusted mouse move every
// KEEP_AWAKE_MS holds it active through the settle and the window; every
// variant pays the same moves.

import { labRoot, ROUNDS, SETTLE_MS, WINDOW_MS, HEADLESS, sleep, only } from './probeConfig.mjs'
import { transformed, startServer } from './idleModeTransform.mjs'
import { readAll, launch, pageInit, mainThread } from './pageProbe.mjs'

// Well inside the rest clock's 5 s default, so the motion never slows.
const KEEP_AWAKE_MS = 500

async function keepAwake(page, ms) {
  const until = performance.now() + ms
  for (let step = 0; performance.now() < until; step++) {
    await page.mouse.move(40 + (step % 2) * 4, 40)
    await sleep(Math.min(KEEP_AWAKE_MS, until - performance.now()))
  }
}

const VARIANTS = only('VARIANTS', [
  { id: 'off', grid: 'off', shared: 'on', logoWrites: 'always' },
  { id: 'old', grid: 'on', shared: 'off', logoWrites: 'always' },
  { id: 'shared', grid: 'on', shared: 'on', logoWrites: 'always' },
  { id: 'now', grid: 'on', shared: 'on', logoWrites: 'presented' },
])
const METRICS = ['gridReadsPerSecond', 'gridReadMsPerSecond', 'mainTaskMsPerSecond', 'scriptMsPerSecond', 'styleMsPerSecond', 'layoutMsPerSecond']
// Two-sided 95% Student t quantiles by degrees of freedom.
const T95 = [NaN, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131]

export function pairedDifferences(rows, baseline = 'old') {
  const summary = []
  for (const view of new Set(rows.map((row) => row.view))) {
    const measured = rows.filter((row) => row.view === view && !row.failed)
    for (const variant of new Set(measured.map((row) => row.variant))) {
      if (variant === baseline) continue
      for (const metric of METRICS) {
        const differences = []
        for (const row of measured.filter((row) => row.variant === variant)) {
          const base = measured.find((other) => other.variant === baseline && other.round === row.round)
          if (base) differences.push(row[metric] - base[metric])
        }
        const n = differences.length
        if (n < 2) continue
        const mean = differences.reduce((sum, value) => sum + value, 0) / n
        const sd = Math.sqrt(differences.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1))
        const half = (T95[n - 1] ?? 1.96) * sd / Math.sqrt(n)
        summary.push({ view, variant, metric, n, mean, low: mean - half, high: mean + half })
      }
    }
  }
  return summary
}

const gridReads = (page) => page.evaluate(() => ({ ...(globalThis.__idleGridReads ?? { calls: 0, ms: 0 }) }))

export async function logoMode() {
  const { server, url } = await startServer(labRoot)
  const browser = await launch()
  const rows = []
  try {
    for (let round = 0; round < ROUNDS; round++) {
      for (const view of ['page', 'scene']) {
        const shift = round % VARIANTS.length
        for (const variant of [...VARIANTS.slice(shift), ...VARIANTS.slice(0, shift)]) {
          if (view === 'page' && variant.id === 'now') continue
          const { grid, shared, logoWrites } = variant
          const context = await browser.createBrowserContext()
          const config = { round, view, variant: variant.id, grid, shared, logoWrites }
          try {
            const page = await context.newPage()
            const errors = []
            page.on('pageerror', (error) => errors.push(String(error)))
            page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
            config.errors = errors
            await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 })
            await page.evaluateOnNewDocument(pageInit, 'authored', false)
            // The hook reads this when each page slot mounts, so it is set before the page's scripts run.
            await page.evaluateOnNewDocument((switches) => {
              globalThis.__idleRenderGrid = switches.grid
              globalThis.__idleGridShared = switches.shared
              globalThis.__idleLogoWrites = switches.logoWrites
            }, { grid, shared, logoWrites })
            await page.goto(url + '/?scene=logo&framed', { waitUntil: 'load', timeout: 60_000 })
            await page.waitForFunction(() => document.querySelector('.logo-word') && document.fonts.status === 'loaded', { timeout: 20_000 })
            // The renderer buttons sit in the tuning panel, which opens closed. Every load
            // opens it, so the panel costs each grid setting the same.
            await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Tweaks')?.click())
            await page.waitForSelector('[data-renderer="gl"]', { timeout: 20_000 })
            if (view === 'scene') await page.click('[data-renderer="gl"]')
            const session = await page.createCDPSession()
            await session.send('Performance.enable')
            await keepAwake(page, SETTLE_MS)
            const before = { idle: await readAll(page), main: await mainThread(session), reads: await gridReads(page), at: performance.now() }
            await keepAwake(page, WINDOW_MS)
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
            console.log([round, view, variant.id, 'phase=' + row.phase, row.rafPerSecond.toFixed(1) + ' raf/s', row.gridReadsPerSecond.toFixed(1) + ' reads/s', row.gridReadMsPerSecond.toFixed(2) + ' read ms/s', row.mainTaskMsPerSecond.toFixed(2) + ' main ms/s', row.scriptMsPerSecond.toFixed(2) + ' script ms/s', row.styleMsPerSecond.toFixed(2) + ' style ms/s', row.layoutMsPerSecond.toFixed(2) + ' layout ms/s', errors.length ? 'errors=' + errors.length : ''].join('  '))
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
    const differences = pairedDifferences(rows)
    for (const { view, variant, metric, n, mean, low, high } of differences) {
      console.log([view, variant + ' − old', metric, mean.toFixed(2), '[' + low.toFixed(2) + ', ' + high.toFixed(2) + ']', 'n=' + n].join('  '))
    }
    return { chrome: await browser.version(), headless: HEADLESS, transformed, rows, differences }
  } finally {
    await browser.close()
    await server.close()
  }
}
