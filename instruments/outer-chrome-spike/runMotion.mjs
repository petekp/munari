// Outer-chrome spike, motion runner: for each device scale, engine and case,
// pose the Surface rigidly (sub-pixel moves, lift, tilt) and compare, at the
// same pose, the at-rest plane, the moving paths and the CSS-transformed card.
// Throwaway: lives only on the outer-chrome-spike branch.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome } from '../findChrome.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const out = process.env.SPIKE_OUT ?? '/tmp/ocs-m'
mkdirSync(out, { recursive: true })
const CASES = (process.env.SPIKE_CASES ?? 'round-plain,outline-solid,outline-dashed,outline-auto,shadow-two,both').split(',')
const DENSITIES = (process.env.SPIKE_DPR ?? '1,1.5,2').split(',').map(Number)
const ENGINES = (process.env.SPIKE_ENGINES ?? 'native,snapdom').split(',')
const TIMING = process.env.SPIKE_TIMING !== '0'
const POSES = {
  rest: {}, 'tx.25': { tx: 0.25 }, 'txy.5': { tx: 0.5, ty: 0.5 }, 'lift1.03': { s: 1.03 },
  ry2: { ry: 2 }, ry8: { ry: 8 }, ry20: { ry: 20 }, rx8: { rx: 8 }, combo: { tx: 0.5, rx: 4, ry: 8, s: 1.02 },
}
const VARIANTS = ['css', 'plane', 'planeEnc', 'exactBlend', 'exactBlendEnc', 'none']
const PAIRS = [['planeEnc', 'exactBlendEnc'], ['plane', 'exactBlend'], ['css', 'planeEnc'], ['css', 'exactBlendEnc'], ['css', 'plane'], ['css', 'exactBlend'], ['css', 'none']]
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
      const s = region.dpr, R = (v) => Math.round(v * s)
      const r = { n: 0, over2: 0, over8: 0, max: 0, maxAt: null }
      for (let y = R(region.outer.y); y < R(region.outer.y + region.outer.height); y++) for (let x = R(region.outer.x); x < R(region.outer.x + region.outer.width); x++) {
        const o = (y * A.width + x) * 4
        const d = Math.max(Math.abs(A.data[o] - B.data[o]), Math.abs(A.data[o + 1] - B.data[o + 1]), Math.abs(A.data[o + 2] - B.data[o + 2]))
        if (!d) continue
        r.n++; if (d > 2) r.over2++; if (d > 8) r.over8++
        if (d > r.max) { r.max = d; r.maxAt = [+(x / s - region.box.x).toFixed(2), +(y / s - region.box.y).toFixed(2), [...A.data.slice(o, o + 3)], [...B.data.slice(o, o + 3)]] }
      }
      return r
    }, a, b, region)
    for (const engine of ENGINES) for (const name of CASES) {
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()) })
      try {
        await page.goto(`${origin}/composite.html?case=${name}&engine=${engine}&motion=1`, { waitUntil: 'load' })
        await page.waitForFunction(() => window.spike, { timeout: 20000 })
        await page.evaluate(() => document.fonts.ready)
        await sleep(300)
        const box = await page.evaluate(() => window.spike.box)
        const shot = () => page.screenshot({ encoding: 'base64' })
        const before = await shot()
        await page.evaluate(() => window.spike.setup())
        const outer = await page.evaluate(() => window.spike.glBox())
        const region = { dpr, box, outer }
        for (const [poseName, p] of Object.entries(POSES)) {
          await page.evaluate((p) => window.spike.pose(p), p)
          const shots = {}
          for (const v of VARIANTS) {
            await page.evaluate((v) => window.spike.draw(v), v)
            await sleep(200)
            shots[v] = await shot()
          }
          const row = { dpr, engine, name, pose: poseName }
          for (const [a, b] of PAIRS) row[`${a}~${b}`] = await compare(shots[a], shots[b], region)
          if (poseName === 'rest') { for (const v of ['plane', 'planeEnc', 'exactBlendEnc', 'css']) row[`page~${v}`] = await compare(before, shots[v], region) }
          if (poseName === 'ry8' || poseName === 'combo') for (const v of VARIANTS) writeFileSync(path.join(out, `${dpr}-${engine}-${name}-${poseName}-${v}.png`), Buffer.from(shots[v], 'base64'))
          rows.push(row)
          const f = (r) => `${r.n}/${r.over2}/${r.over8} Δ${r.max}`
          console.log(`dpr ${dpr} ${engine.padEnd(7)} ${name.padEnd(15)} ${poseName.padEnd(9)} ${Object.keys(row).filter((k) => k.includes('~')).map((k) => `${k}[${f(row[k])}]`).join(' ')}`)
        }
        if (errors.length) console.log(`  ERR ${errors.join(' | ').slice(0, 300)}`)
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
        await page.goto(`${origin}/composite.html?case=shadow-24&engine=${engine}&w=800&h=513&motion=1`, { waitUntil: 'load' })
        await page.waitForFunction(() => window.spike, { timeout: 20000 })
        await page.evaluate(() => window.spike.setup())
        const t = await page.evaluate(() => window.spike.timingMotion())
        rows.push({ dpr, engine, timingMotion: t })
        console.log(`TIMING dpr ${dpr} ${engine} 800x513 shadow-24 posed tx .5 ry 8: ${JSON.stringify(t)}`)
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
