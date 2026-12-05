// Diagnostic only: times the lamp page's readiness on the hosted runner.
import os from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { requireChrome } from '../findChrome.mjs'
import { applySourcePatches, patchesForFile } from '../sourcePatches.mjs'
import { sourcePatches } from './sourcePatches.mjs'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const LOADS = Number(process.env.DIAG_LOADS ?? 6)
const LIMIT_MS = Number(process.env.DIAG_LIMIT_MS ?? 100_000)
console.log('cpus', os.cpus().length, os.cpus()[0]?.model)
const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 } })
await server.listen()
const base = `http://localhost:${server.httpServer.address().port}/`
const lampMarker = 'const checkOpening = () => {'
const reliefMarker = 'state.shadow.layoutCurrent = () =>'
const reliefProbe = 'window.__reliefDebug = () => ({ applied: appliedPlan, previous: previousPlan, last: lastLayout, now: JSON.stringify(measureRelief(inner, inner)), worker: !!worker, requestId, pending: !!pendingPlan });'
const lampProbe = 'window.__lampTerms = () => ({ fonts: document.fonts.status, layout: pass.layoutCurrent(), headline: headlineReady, bulb: !!state.bulb.renderer, backdrop: !!state.bulb.backdrop?.ready(), building: wait.building(), bulbBuilding: state.bulb.wait?.building() ?? null, complete });'

async function load(browser, engine, index, intercept) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error).slice(0, 200)))
  page.on('console', message => { if (['error', 'warning'].includes(message.type())) errors.push(message.type() + ': ' + message.text().slice(0, 200)) })
  await page.setViewport({ width: 390, height: 850, deviceScaleFactor: 1 })
  await page.evaluateOnNewDocument(() => {
    window.handoff = { draw: false, copies: [], draws: 0, blocked: null, uploads: 0 }
    window.__frames = 0
    window.__longest = 0
    let last = 0
    const tick = now => { if (last) window.__longest = Math.max(window.__longest, now - last); last = now; window.__frames++; requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })
  if (process.env.DIAG_CPU) await (await page.createCDPSession()).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.DIAG_CPU) })
  const workers = []
  page.on('workercreated', w => workers.push(['created', Math.round((Date.now() - t0) / 100) / 10, w.url().replace(base, '/')]))
  page.on('workerdestroyed', w => workers.push(['destroyed', Math.round((Date.now() - t0) / 100) / 10, w.url().replace(base, '/')]))
  const open = new Map()
  page.on('request', r => open.set(r, r.url().replace(base, '/')))
  page.on('requestfinished', r => open.delete(r))
  page.on('requestfailed', r => open.delete(r))
  let t0 = Date.now()
  if (intercept) await page.setRequestInterception(true)
  let lampPatched = null
  if (intercept) page.on('request', async request => {
    const pathname = new URL(request.url()).pathname
    const servedFile = pathname.startsWith('/@fs/') ? pathname.slice('/@fs'.length) : path.join(ROOT, 'apps', 'lab', pathname)
    const isLamp = servedFile.endsWith('/scenes/light/LightLamp.tsx')
    if (!isLamp && patchesForFile(sourcePatches, servedFile).length === 0) { await request.continue(); return }
    try {
      const response = await fetch(request.url())
      let body = await response.text()
      if (isLamp) { lampPatched = body.includes(lampMarker) && body.includes(reliefMarker); body = body.replace(lampMarker, lampProbe + lampMarker).replace(reliefMarker, reliefProbe + reliefMarker) }
      else body = applySourcePatches(sourcePatches, servedFile, body, { staleGpu: false, fault: false })
      await request.respond({ contentType: 'text/javascript', body })
    } catch (error) { errors.push(String(error)); await request.abort() }
  })
  const url = new URL(base)
  url.search = new URLSearchParams({ scene: 'postcard', framed: '' })
  if (engine === 'snapdom') url.searchParams.set('capture', 'snapdom')
  t0 = Date.now()
  await page.goto(url.href, { waitUntil: 'networkidle0', timeout: LIMIT_MS })
  const tGoto = Date.now() - t0
  const samples = []
  let outcome = 'timeout'
  while (Date.now() - t0 < LIMIT_MS) {
    const s = await page.evaluate(() => ({
      ready: document.querySelector('.light-page')?.dataset.pageReady ?? null,
      live: !!document.querySelector('[data-api-live] .postcard-addr input'),
      degraded: !!document.querySelector('.light-host[data-degraded]'),
      frames: window.__frames, longest: Math.round(window.__longest),
      terms: window.__lampTerms?.() ?? null,
      relief: window.__lampTerms?.().layout === false ? window.__reliefDebug?.() : undefined,
      card: (() => { const c = document.querySelector('[data-api-live] .postcard-card'); if (!c) return null; const r = c.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), c.offsetWidth, getComputedStyle(c).transform] })(),
      hiddenRelief: Array.from(document.querySelectorAll('[data-relief]'), e => !!e.closest('[hidden], [aria-hidden="true"]')),
    }))
    await page.evaluate(() => { window.__longest = 0 })
    samples.push({ t: Math.round((Date.now() - t0) / 100) / 10, ...s })
    if (s.ready) { outcome = s.live ? 'enhanced' : 'native'; break }
    await new Promise(resolve => setTimeout(resolve, 2000))
  }
  const last = samples.at(-1)
  console.log(JSON.stringify({ engine, index, intercept, outcome, workers, open: outcome === 'enhanced' ? undefined : [...open.values()], tGoto, tReady: last.t, frames: last.frames, lampPatched, errors: errors.slice(0, 6) }))
  if (outcome !== 'enhanced') for (const s of samples.slice(0, 3)) console.log('  ', JSON.stringify(s))
  await page.close()
}

for (const engine of ['native', 'snapdom']) {
  const browser = await puppeteer.launch({
    executablePath: requireChrome(), headless: true,
    args: [...WEBGPU_CHROME_ARGS, ...(process.env.DIAG_ARGS ? process.env.DIAG_ARGS.split(' ') : []), ...(engine === 'native' ? ['--enable-features=CanvasDrawElement'] : [])],
  })
  try { for (let i = 0; i < LOADS; i++) for (const intercept of i % 2 ? [false, true] : [true, false]) await load(browser, engine, i, intercept) }
  finally { await browser.close() }
}
await server.close()
