// Outer-chrome spike, layer A runner. For each device scale, engine and case:
// screenshot the page, capture the card through a padded host, show the
// capture in its place, screenshot again, and count differing pixels in the
// card's ink box plus a margin, split into box and apron.
// Throwaway: lives only on the outer-chrome-spike branch.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome } from '../findChrome.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const out = process.env.SPIKE_OUT ?? '/tmp/ocs-a'
mkdirSync(out, { recursive: true })
const CASES = (process.env.SPIKE_CASES ?? 'inset,outline-solid,outline-offset-round,outline-dashed,outline-auto,shadow-two,shadow-24,both').split(',')
const DENSITIES = (process.env.SPIKE_DPR ?? '1,1.5,2').split(',').map(Number)
const ENGINES = (process.env.SPIKE_ENGINES ?? 'native,snapdom').split(',')
const MARGIN = 8
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const server = await createServer({
  configFile: false, root: here, cacheDir: path.join(out, '.vite'), logLevel: 'warn',
  server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const rows = []
try {
  for (const dpr of DENSITIES) {
    const browser = await puppeteer.launch({
      executablePath: findChrome(), headless: true, defaultViewport: null,
      args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', `--force-device-scale-factor=${dpr}`, '--window-size=700,500'],
    })
    const reader = await browser.newPage()
    const compare = (a, b, region) => reader.evaluate(async (a, b, region) => {
      const decode = async (data) => {
        const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode()
        const c = document.createElement('canvas'); c.width = image.width; c.height = image.height
        const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(image, 0, 0)
        return x.getImageData(0, 0, c.width, c.height)
      }
      const A = await decode(a); const B = await decode(b)
      const s = region.dpr
      const L = Math.round(region.outer.x * s), T = Math.round(region.outer.y * s)
      const R = Math.round((region.outer.x + region.outer.width) * s), Bt = Math.round((region.outer.y + region.outer.height) * s)
      const inBox = (x, y) => x >= Math.round(region.box.x * s) && x < Math.round((region.box.x + region.box.width) * s) && y >= Math.round(region.box.y * s) && y < Math.round((region.box.y + region.box.height) * s)
      const inPad = (x, y) => x >= Math.round(region.pad.x * s) && x < Math.round((region.pad.x + region.pad.width) * s) && y >= Math.round(region.pad.y * s) && y < Math.round((region.pad.y + region.pad.height) * s)
      const r = { box: 0, apron: 0, beyond: 0, maxDelta: 0, ink: 0 }
      for (let y = T; y < Bt; y++) for (let x = L; x < R; x++) {
        const o = (y * A.width + x) * 4
        const d = Math.max(Math.abs(A.data[o] - B.data[o]), Math.abs(A.data[o + 1] - B.data[o + 1]), Math.abs(A.data[o + 2] - B.data[o + 2]))
        if (!inBox(x, y) && (A.data[o] !== 255 || A.data[o + 1] !== 255 || A.data[o + 2] !== 255)) r.ink++
        if (!d) continue
        r.maxDelta = Math.max(r.maxDelta, d)
        if (inBox(x, y)) r.box++; else if (inPad(x, y)) r.apron++; else r.beyond++
      }
      return r
    }, a, b, region)
    for (const engine of ENGINES) for (const name of CASES) {
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      try {
        await page.goto(`${origin}/?case=${name}`, { waitUntil: 'load' })
        await page.waitForFunction(() => window.spike, { timeout: 20000 })
        await page.evaluate(() => document.fonts.ready)
        await sleep(300)
        const pad = await page.evaluate(() => window.spike.inkBox())
        const box = { x: 80, y: 80, width: 320, height: 200 }
        const outer = { x: pad.x - MARGIN, y: pad.y - MARGIN, width: pad.width + 2 * MARGIN, height: pad.height + 2 * MARGIN }
        const before = await page.screenshot({ encoding: 'base64' })
        const ms = await page.evaluate((e) => window.spike.capture(e), engine)
        await sleep(400)
        const after = await page.screenshot({ encoding: 'base64' })
        const r = await compare(before, after, { dpr, box, pad, outer })
        const row = { dpr, engine, name, padCss: Number((pad.x === 80 ? 0 : 80 - pad.x).toFixed(3)), ms: Number(ms.toFixed(2)), ...r, errors }
        rows.push(row)
        console.log(`dpr ${dpr} ${engine.padEnd(7)} ${name.padEnd(22)} ink-outside-box ${String(r.ink).padStart(6)}  differ box ${r.box} apron ${r.apron} beyond-pad ${r.beyond} maxΔ ${r.maxDelta}  capture ${row.ms} ms${errors.length ? ' ERR ' + errors.join(' | ') : ''}`)
        writeFileSync(path.join(out, `${dpr}-${engine}-${name}-page.png`), Buffer.from(before, 'base64'))
        writeFileSync(path.join(out, `${dpr}-${engine}-${name}-capture.png`), Buffer.from(after, 'base64'))
      } catch (error) {
        console.log(`dpr ${dpr} ${engine} ${name} FAILED ${error.message}`)
        rows.push({ dpr, engine, name, error: String(error) })
      } finally {
        await page.close()
      }
    }
    await browser.close()
  }
} finally {
  writeFileSync(path.join(out, 'rows.json'), JSON.stringify(rows, null, 2))
  await server.close()
}
