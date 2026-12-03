// Light page readiness costs — the framed production page, no artificial network
// delays or screencast. A saved source baseline gives an alternating comparison
// in fresh Chrome profiles. Keep runs short: host overload invalidates timings.
import assert from 'node:assert/strict'
import {mkdir, writeFile} from 'node:fs/promises'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import {cpus, loadavg, tmpdir} from 'node:os'
import {build, preview} from 'vite'
import puppeteer from 'puppeteer-core'
import {sourcePatchPlugin} from '../sourcePatches.mjs'
import {sourcePatches} from './sourcePatches.mjs'
import {setChromeViewport} from '../chromeViewport.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { requireChrome } from '../findChrome.mjs'

const root = path.resolve(import.meta.dirname, '../../apps/lab')
const output = process.env.PROFILE_OUTPUT ?? path.join(tmpdir(), 'munari-light-profile')
const baseline = process.env.PROFILE_BASELINE
const pairs = Number(process.env.PROFILE_PAIRS ?? 1)
assert.ok(Number.isInteger(pairs) && pairs >= 1 && pairs <= 3, 'PROFILE_PAIRS must be 1, 2, or 3')
const variants = baseline ? ['baseline', 'optimized'] : ['optimized']
function requireHeadroom() {
  const load = loadavg()[0]
  // An operating guard, not an application budget. Stop at a one-minute
  // load of three quarters of the logical CPU count before adding more work.
  assert.ok(load < cpus().length * .75, `Host load ${load.toFixed(1)} is too high for a trustworthy profile; stop and retry after it settles`)
  return load
}
requireHeadroom()
await mkdir(output, {recursive: true})
function observer(useBaseline = false) {
  const patch = sourcePatchPlugin('readiness-cost-observer', sourcePatches)
  return {name: patch.name, enforce: 'pre',
    transformIndexHtml: {order: 'pre', handler(html) { return useBaseline && baseline ? readFileSync(path.join(baseline, 'index.html'), 'utf8') : html }},
    transform(code, id) {
    if (useBaseline && baseline && id.includes('/src/scenes/light/') && !id.includes('?')) {
      const file = path.join(baseline, 'light', path.basename(id))
      code = readFileSync(file, 'utf8')
    }
    const patched = patch.transform(code, id)
    if (patched === null) return useBaseline ? code : undefined
    return patched
  }}
}

const servers = []
const results = []
let browser
try {
  for (const variant of variants) {
    requireHeadroom()
    const useBaseline = variant === 'baseline'
    const outDir = path.join(output, variant)
    await build({root, plugins: [observer(useBaseline)], worker: {plugins: () => [observer(useBaseline)]}, logLevel: 'warn', build: {outDir, emptyOutDir: true}})
    const server = await preview({root, logLevel: 'warn', build: {outDir}, preview: {host: '127.0.0.1', port: 0}})
    servers.push(server)
  }
  for (let run = 0; run < pairs * variants.length; run++) {
    const hostLoad = requireHeadroom()
    const index = run % variants.length, variant = variants[index], server = servers[index]
    // Puppeteer already closes its own process group on interruption. Its
    // launch signal also bounds a stalled run, including protocol calls/close.
    browser = await puppeteer.launch({executablePath: requireChrome(), headless: false, defaultViewport: null, signal: AbortSignal.timeout(15_000), args: [...WEBGPU_CHROME_ARGS,'--enable-features=CanvasDrawElement']})
    const page = await browser.newPage(), errors = [], consoleErrors = []
    page.setDefaultTimeout(10_000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
    await setChromeViewport(page, {width: 1280, height: 700})
    await page.setCacheEnabled(false)
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?scene=light&framed`, {waitUntil: 'load'})
    await page.waitForFunction(() => document.documentElement.dataset.pageReady === 'true')
    const observed = await page.evaluate(() => ({url: location.href, origin: performance.timeOrigin, viewport: {width: innerWidth, height: innerHeight, dpr: devicePixelRatio}, visibility: document.visibilityState, events: window.__lightProfile ?? [], enhanced: !!document.querySelector('[data-headline-ready]'), lit: document.querySelector('.light-page')?.dataset.lit}))
    await writeFile(path.join(output, `run-${run}.json`), JSON.stringify({document: observed, errors, consoleErrors}, null, 2))
    assert.deepEqual(errors, [])
    assert.ok(observed.enhanced, 'Profile must reach enhanced rendering')
    for(const name of ['entry-evaluated','fonts-ready','composition-ready','page-ready'])assert.ok(observed.events.some(event=>event.name===name&&Number.isFinite(event.time)),`Profile observation did not reach ${name}`)
    for(const event of observed.events.filter(event=>event.name==='worker-received'))assert.ok(Number.isFinite(event.worker?.start)&&Number.isFinite(event.worker?.duration)&&event.worker.duration>=0,'A worker response must carry the worker timing observation')
    const result = {run, variant, hostLoad, document: observed}
    results.push(result)
    console.log(JSON.stringify({run, variant, events: observed.events.map(event => ({...event, time: event.time - observed.origin}))}))
    await writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2))
    await browser.close(); browser = null
  }
} finally {
  await browser?.close()
  await Promise.all(servers.map(server => new Promise(resolve => server.httpServer.close(resolve))))
}
