// Temporary repro for gate:gpu's warped fisheye click: runs checkFisheye's steps N times and reports the misses.
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { openGatePage } from '../gpuGatePage.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { waitForStudio } from './helpers.mjs'
import { waitForCanvasSettle } from '../gpuSettle.mjs'
import { findChrome } from '../findChrome.mjs'

const N = Number(process.env.N ?? 40)
const OUT = process.env.OUT ?? '/tmp/fisheye-repro.json'
const extra = (process.env.EXTRA_ARGS ?? '').split(' ').filter(Boolean)
const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const server = await createServer({ configFile: path.join(labRoot, 'vite.config.ts'), root: labRoot, logLevel: 'silent', server: { host: '127.0.0.1', port: 0, strictPort: false } })
await server.listen()
const baseUrl = 'http://127.0.0.1:' + server.httpServer.address().port
const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: [...WEBGPU_CHROME_ARGS, ...extra, '--enable-features=CanvasDrawElement', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...(process.env.CI ? ['--no-sandbox'] : [])] })
const snap = (page) => page.evaluate(() => { const s = window.__gpuStudio.stats(); return { r: s.renderCount, c: s.workClaims, p: s.framePending, t: Math.round(s.elapsedMs), f: window.__gpuStudio.fisheyeState() } })
const trials = []
try {
  for (let i = 0; i < N; i++) {
    const { page, errors } = await openGatePage(browser, baseUrl + '/?scene=gpu-studio&bare=1&tab=fisheye', { width: 1200, height: 900, deviceScaleFactor: 2 })
    try {
      await page.waitForFunction(() => Boolean(window.__gpuStudio), { timeout: 10_000 })
      if (process.env.THROTTLE) { const cdp = await page.createCDPSession(); await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.THROTTLE) }) }
      const MODE = process.env.MODE ?? 'gate'
      if (i === 0) trials.adapter = await page.evaluate(async () => { const a = await navigator.gpu?.requestAdapter(); return a ? { ...a.info, vendor: a.info.vendor, arch: a.info.architecture, desc: a.info.description, fallback: a.info.isFallbackAdapter } : null })
      await waitForStudio(page, 'Fisheye in the scene', () => window.__gpuStudio?.presentation() === 'scene')
      await page.evaluate(() => {
        window.__downs = []
        const rec = (type) => (e) => { const s = window.__gpuStudio.stats(); const near = [8, 9, 10, 11].map((k) => [k, window.__gpuStudio.fisheyePoint(k, 'row')?.y]); window.__downs.push({ type, r: s.renderCount, f: window.__gpuStudio.fisheyeState(), x: e.clientX, y: e.clientY, under: near.reduce((b, n) => (Math.abs(n[1] - e.clientY) < Math.abs(b[1] - e.clientY) ? n : b))[0] }) }
        window.addEventListener('pointermove', rec('move'), { capture: true, once: true })
        window.addEventListener('pointerdown', rec('down'), { capture: true })
        window.addEventListener('pointerup', rec('up'), { capture: true })
      })
      const beforeSet = await snap(page)
      await page.evaluate(() => window.__gpuStudio?.setFisheyeFocus(12))
      const afterSet = await snap(page)
      const wait = MODE === 'fixed'
        ? await waitForStudio(page, 'Fisheye lens at rest on row 12', () => { const l = window.__gpuStudio?.fisheyeState(); return l?.resting === true && l.focusRow === 12 })
        : MODE === 'settle'
        ? await waitForCanvasSettle(page, () => page.evaluate(() => window.__gpuStudio?.stats?.()), 'Fisheye focus', 2500)
        : await waitForStudio(page, 'Fisheye focus work', () => (window.__gpuStudio?.stats().workClaims ?? 1) === 0)
      const atWait = await snap(page)
      if (MODE !== 'fixed') await sleep(150)
      const atPoint = await snap(page)
      const rowPt = await page.evaluate(() => window.__gpuStudio?.fisheyePoint(9, 'row'))
      await page.mouse.click(rowPt.x, rowPt.y)
      await sleep(150)
      const clickedText = await page.$eval('[data-testid="fisheye-clicked"]', (el) => el.textContent)
      const downs = await page.evaluate(() => window.__downs)
      const t = { i, ok: clickedText === 'row: 9', clickedText, rowPt, beforeSet, afterSet, waitRenders: wait.renders, atWait, atPoint, downs, errors: errors.slice(0, 3) }
      trials.push(t)
      console.log(JSON.stringify({ i, ok: t.ok, clickedText, waitRenders: wait.renders, atWait: atWait.f, atPoint: atPoint.f, rPoint: atPoint.r, downs: downs.map((d) => [d.type, d.r, d.f && Math.round(d.f.focusDomY * 10) / 10, d.f && Math.round(d.f.amp * 1000) / 1000, 'under', d.under]) }))
    } catch (error) {
      trials.push({ i, ok: false, error: String(error).slice(0, 300) })
      console.log(JSON.stringify({ i, ok: false, error: String(error).slice(0, 300) }))
    } finally {
      await page.close()
    }
  }
} finally {
  writeFileSync(OUT, JSON.stringify({ adapter: trials.adapter, n: trials.length, fails: trials.filter((t) => !t.ok).length, trials }, null, 1))
  console.log('fails', trials.filter((t) => !t.ok).length, 'of', trials.length, 'adapter', JSON.stringify(trials.adapter))
  await browser.close()
  await server.close()
}
