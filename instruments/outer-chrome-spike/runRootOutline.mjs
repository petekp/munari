// Runner for rootOutline.ts: captures each case on both engines and counts
// pixels where snapDOM differs from html-in-canvas, overall and on the
// 3 device px ring along the box edge. Throwaway (outer-chrome-spike).
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome } from '../findChrome.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const out = process.env.SPIKE_OUT ?? '/tmp/ocs-root'
mkdirSync(out, { recursive: true })
const server = await createServer({
  configFile: false, root: here, cacheDir: path.join(out, '.vite'), logLevel: 'warn',
  server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
try {
  for (const dpr of [1, 2]) {
    const browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, defaultViewport: null,
      args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', `--force-device-scale-factor=${dpr}`, '--window-size=800,600'] })
    const pages = {}
    for (const engine of ['native', 'snapdom']) {
      const page = await browser.newPage()
      page.on('pageerror', (e) => console.log('pageerror', engine, String(e)))
      page.on('console', (m) => console.log('console', engine, m.type(), m.text().slice(0, 300)))
      await page.goto(`${origin}/rootOutline.html?engine=${engine}`, { waitUntil: 'load' })
      await page.waitForFunction(() => window.rootOutline, { timeout: 20000 })
      pages[engine] = page
    }
    const cases = await pages.native.evaluate(() => window.rootOutline.cases)
    for (const name of [...cases, 'toggle:root-inset-3', 'toggle:root-border']) {
      const shots = {}
      for (const engine of ['native', 'snapdom']) { await pages[engine].bringToFront(); shots[engine] = await pages[engine].evaluate((n) => window.rootOutline.capture(n.replace('toggle:', ''), n.startsWith('toggle:')), name) }
      for (const [engine, s] of Object.entries(shots)) writeFileSync(path.join(out, `${dpr}-${name.replace(':', '-')}-${engine}.png`), Buffer.from(s.url.split(',')[1], 'base64'))
      const r = await pages.native.evaluate(async (a, b, dpr) => {
        const decode = async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0); return x.getImageData(0, 0, c.width, c.height) }
        const A = await decode(a), B = await decode(b)
        if (A.width !== B.width || A.height !== B.height) return { sizeMismatch: [A.width, A.height, B.width, B.height] }
        const ring = 3 * dpr
        const r = { all: 0, ring: 0, maxDelta: 0, ringMax: 0, over4: 0 }
        for (let y = 0; y < A.height; y++) for (let x = 0; x < A.width; x++) {
          const o = (y * A.width + x) * 4
          const d = Math.max(...[0, 1, 2, 3].map((k) => Math.abs(A.data[o + k] - B.data[o + k])))
          if (!d) continue
          r.all++; r.maxDelta = Math.max(r.maxDelta, d); if (d > 4) r.over4++
          if (x < ring || y < ring || x >= A.width - ring || y >= A.height - ring) { r.ring++; r.ringMax = Math.max(r.ringMax, d) }
        }
        return r
      }, shots.native.url, shots.snapdom.url, dpr)
      console.log(`dpr ${dpr} ${name.padEnd(14)} size ${shots.native.size}/${shots.snapdom.size} snapdom-vs-native ${JSON.stringify(r)}`)
    }
    await browser.close()
  }
} finally {
  await server.close()
}
