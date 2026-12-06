// Outer-chrome spike, layer B runner: for each device scale, engine and case,
// screenshot the page, then the content mesh alone and with the chrome pass
// drawn after it and before it, and count differing pixels against the page.
// Throwaway: lives only on the outer-chrome-spike branch.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome } from '../findChrome.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const out = process.env.SPIKE_OUT ?? '/tmp/ocs-b'
mkdirSync(out, { recursive: true })
const CASES = (process.env.SPIKE_CASES ?? 'round-plain,inset,outline-solid,outline-dashed,outline-auto,outline-offset-round,shadow-two,shadow-24,both').split(',')
const DENSITIES = (process.env.SPIKE_DPR ?? '1,2').split(',').map(Number)
const ENGINES = (process.env.SPIKE_ENGINES ?? 'native,snapdom').split(',')
const TIMING = process.env.SPIKE_TIMING !== '0'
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
      args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', `--force-device-scale-factor=${dpr}`, '--window-size=1100,800'],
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
      const R = (v) => Math.round(v * s)
      const inside = (r, x, y) => x >= R(r.x) && x < R(r.x + r.width) && y >= R(r.y) && y < R(r.y + r.height)
      const r = { box: 0, apron: 0, beyond: 0, maxDelta: 0, boxMax: 0, apronMax: 0, apronMaxAt: null, boxMaxAt: null }
      for (let y = R(region.outer.y); y < R(region.outer.y + region.outer.height); y++) for (let x = R(region.outer.x); x < R(region.outer.x + region.outer.width); x++) {
        const o = (y * A.width + x) * 4
        const d = Math.max(Math.abs(A.data[o] - B.data[o]), Math.abs(A.data[o + 1] - B.data[o + 1]), Math.abs(A.data[o + 2] - B.data[o + 2]))
        if (!d) continue
        r.maxDelta = Math.max(r.maxDelta, d)
        if (inside(region.box, x, y)) { r.box++; if (d > r.boxMax) { r.boxMax = d; r.boxMaxAt = [x / s - region.box.x, y / s - region.box.y, [...A.data.slice(o, o + 3)], [...B.data.slice(o, o + 3)]] } } else if (inside(region.pad, x, y)) { r.apron++; if (d > r.apronMax) { r.apronMax = d; r.apronMaxAt = [x / s - region.box.x, y / s - region.box.y, [...A.data.slice(o, o + 3)], [...B.data.slice(o, o + 3)]] } } else r.beyond++
      }
      return r
    }, a, b, region)
    for (const engine of ENGINES) for (const name of CASES) {
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()) })
      try {
        await page.goto(`${origin}/composite.html?case=${name}&engine=${engine}`, { waitUntil: 'load' })
        await page.waitForFunction(() => window.spike, { timeout: 20000 })
        await page.evaluate(() => document.fonts.ready)
        await sleep(300)
        const pad = await page.evaluate(() => window.spike.inkBox())
        const box = await page.evaluate(() => window.spike.box)
        const outer = { x: pad.x - MARGIN, y: pad.y - MARGIN, width: pad.width + 2 * MARGIN, height: pad.height + 2 * MARGIN }
        const shot = (n) => page.screenshot({ encoding: 'base64' }).then((b) => { writeFileSync(path.join(out, `${dpr}-${engine}-${name}-${n}.png`), Buffer.from(b, 'base64')); return b })
        const before = await shot('page')
        const setup = await page.evaluate(() => window.spike.setup())
        const row = { dpr, engine, name, pad: setup.pad, backend: setup.backend, identity: setup.identity, compileMs: { plane: +setup.planeCompile.toFixed(1), content: +setup.contentCompile.toFixed(1), chrome: +setup.chromeCompile.toFixed(1) } }
        const shots = {}
        for (const variant of (process.env.SPIKE_VARIANTS ?? 'none,noA2C,after,before,encNone,exact,exactA2C,exactLib,exactLibNoA2C').split(',')) {
          await page.evaluate((v) => window.spike.draw(v), variant)
          await sleep(250)
          shots[variant] = await shot(variant)
          row[variant] = await compare(before, shots[variant], { dpr, box, pad, outer })
        }
        if (shots.plane) {
          row.switch = {}
          for (const moving of Object.keys(shots).filter((k) => k !== 'plane')) row.switch[moving] = await compare(shots.plane, shots[moving], { dpr, box, pad, outer })
        }
        row.errors = errors
        rows.push(row)
        const f = (r) => `box ${r.box}/Δ${r.boxMax} apron ${r.apron}/Δ${r.apronMax} beyond ${r.beyond}`
        console.log(`dpr ${dpr} ${engine.padEnd(7)} ${name.padEnd(21)} pad ${setup.pad} id[int ${setup.identity.interior} edge ${setup.identity.edge} Δ${setup.identity.maxDelta}] ${Object.keys(row).filter((k) => row[k] && row[k].box !== undefined).map((k) => `${k}[${f(row[k])}]`).join(' ')} ${row.switch ? 'SWITCH ' + Object.entries(row.switch).map(([k, r]) => `${k}[${f(r)}]`).join(' ') + ' ' : ''}compile p${row.compileMs.plane}/c${row.compileMs.content}/ch${row.compileMs.chrome}${errors.length ? ' ERR ' + errors.join(' | ').slice(0, 300) : ''}`)
      } catch (error) {
        console.log(`dpr ${dpr} ${engine} ${name} FAILED ${error.message}`)
        rows.push({ dpr, engine, name, error: String(error), errors })
      } finally {
        await page.close()
      }
    }
    if (TIMING) for (const engine of ENGINES) {
      const page = await browser.newPage()
      try {
        await page.goto(`${origin}/composite.html?case=shadow-24&engine=${engine}&w=800&h=513`, { waitUntil: 'load' })
        await page.waitForFunction(() => window.spike, { timeout: 20000 })
        await page.evaluate(() => window.spike.setup())
        const t = await page.evaluate(() => window.spike.timing())
        const c = await page.evaluate(() => window.spike.captureCost())
        rows.push({ dpr, engine, timing: t, capture: c })
        console.log(`TIMING dpr ${dpr} ${engine} 800x513 shadow-24: split ${JSON.stringify(t.split)} upload ${JSON.stringify(t.upload)} frame ${JSON.stringify(t.frame)} capture ${JSON.stringify(c)}`)
      } catch (error) {
        console.log(`TIMING dpr ${dpr} ${engine} FAILED ${error.message}`)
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
