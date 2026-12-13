// Raster tile sweep — the element-capture fixture's page raster and its copy across spacer heights, scrolls, windows and page edits (platform.md #52).
// Run from the repo root: CONFIG=instruments/element-capture/tile-sweep/<config>.json node instruments/element-capture/tile-sweep/sweep.mjs
// A config sets DPR, WINDOWS, CASES and OUT, or RUNS (a list of such configs). Each case may set h (spacer height), scroll, ref, css, add, hide, unhide, pre, dom, evalJs and tag. Spike code, not a gate.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createServer } from 'vite'
import { launchChrome, requireChrome } from '../../findChrome.mjs'

import { execFileSync } from 'node:child_process'
if (process.env.CONFIG && !process.env.SUBRUN) {
  const cfg = JSON.parse(readFileSync(process.env.CONFIG, 'utf8'))
  if (cfg.RUNS) {
    for (const [i, run] of cfg.RUNS.entries()) {
      const file = process.env.CONFIG + '.run' + i + '.json'
      writeFileSync(file, JSON.stringify(run))
      try { execFileSync(process.execPath, [import.meta.filename], { stdio: 'inherit', env: { ...process.env, CONFIG: file, SUBRUN: '1' } }) } catch (e) { console.log('RUN ' + i + ' failed ' + e.status) }
    }
    process.exit(0)
  }
}
const ROOT = path.resolve(import.meta.dirname, '../../..')
const here = path.join(ROOT, 'instruments/element-capture')
const env = { ...process.env, ...(process.env.CONFIG ? Object.fromEntries(Object.entries(JSON.parse(readFileSync(process.env.CONFIG, 'utf8'))).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])) : {}) }
const DPR = Number(env.DPR ?? 2)
const WINDOWS = (env.WINDOWS ?? '1200x2400').split(',')
const CASES = JSON.parse(env.CASES ?? '[{"h":228},{"h":229}]') // {h, scroll?, target?}
const FLAGS = (env.FLAGS ?? '').split(' ').filter(Boolean)
const TARGET = env.TARGET ?? 'cms-visible'
const COPY = env.COPY !== '0'
const OUT = env.OUT ?? '/tmp/r2-sweep'
mkdirSync(OUT, { recursive: true })

const server = await createServer({
  configFile: false, root: here, publicDir: path.join(ROOT, 'apps', 'lab', 'public'), logLevel: 'warn',
  resolve: { alias: { '@munari/core': path.join(ROOT, 'packages', 'core', 'src', 'index.ts') } },
  server: { port: 0, fs: { allow: [ROOT] } },
})
await server.listen()
const base = server.resolvedUrls.local[0]
const results = []
const settle = (page, n = 4) => page.evaluate((n) => new Promise((r) => { let l = n; const t = () => (--l <= 0 ? r() : requestAnimationFrame(t)); requestAnimationFrame(t) }), n)

try {
  for (const win of WINDOWS) {
    const browser = await launchChrome({
      executablePath: requireChrome(), headless: true, defaultViewport: null, protocolTimeout: 600_000,
      args: [...(env.NOFLAG === '1' ? [] : ['--enable-features=CanvasDrawElement']), '--force-device-scale-factor=' + DPR, '--window-size=' + win.replace('x', ','), '--hide-scrollbars',
        '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...FLAGS],
    })
    const version = await browser.version()
    try {
      if (env.GPUINFO === '1') {
        const g = await browser.newPage()
        await g.goto('chrome://gpu', { waitUntil: 'load' })
        await new Promise((r) => setTimeout(r, 1500))
        const text = await g.evaluate(() => { const app = document.querySelector('info-view'); return (app?.shadowRoot ?? document).textContent })
        console.log('GPUINFO ' + JSON.stringify(text.split('\n').map(s => s.trim()).filter(s => /Skia|Graphite|Rasteriz|Canvas|Ganesh|Vulkan|Metal|ANGLE|MSAA|GL_RENDERER/i.test(s)).slice(0, 40)))
        await g.close()
      }
      const page = await browser.newPage()
      page.setDefaultTimeout(60_000)
      await page.goto(base + '?engine=html-in-canvas', { waitUntil: 'load' })
      await page.waitForFunction(() => globalThis.__elementCapture !== undefined)
      const state = await page.evaluate(() => globalThis.__elementCapture.ready())
      const inner = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, document.documentElement.scrollHeight])
      console.log(JSON.stringify({ win, version, state, inner, flags: FLAGS }))
      let ref = null
      for (const c of CASES) {
        await page.evaluate((c, id) => {
          document.querySelector('.ec-offsets').style.height = c.h + 'px'
          if (c.css !== undefined) { let st = document.getElementById('r2css'); if (!st) { st = document.createElement('style'); st.id = 'r2css'; document.head.append(st) } st.textContent = c.css }
          if (c.add !== undefined) { let a = document.getElementById('r2add'); if (!a) { a = document.createElement('div'); a.id = 'r2add'; a.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0'; document.body.append(a) } a.innerHTML = c.add }
          if (c.hide) for (const e of document.querySelectorAll(c.hide)) e.style.visibility = 'hidden'
          if (c.unhide) for (const e of document.querySelectorAll(c.unhide)) e.style.visibility = ''
          if (c.pre !== undefined) document.querySelector('.ec-grid').style.paddingTop = c.pre + 'px'
          scrollTo(0, c.scroll ?? 0)
        }, c, TARGET)
        await settle(page, 6)
        const shot = await page.screenshot({ encoding: 'base64' })
        const info = await page.evaluate(async (shot, id, keep) => {
          const el = document.querySelector('[data-ec-target="' + id + '"]')
          const r = el.getBoundingClientRect()
          const dpr = devicePixelRatio
          const img = new Image(); img.src = 'data:image/png;base64,' + shot; await img.decode()
          const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height
          const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0)
          const x = Math.round(r.left * dpr), y = Math.round(r.top * dpr)
          const w = Math.round(r.right * dpr) - x, h = Math.round(r.bottom * dpr) - y
          const data = cx.getImageData(x, y, w, h).data
          const g = globalThis.__r2 ??= {}
          let diff = null
          if (g.ref && g.ref.w === w && g.ref.h === h) {
            let px = 0, max = 0; const rows = new Set(); const samples = []
            for (let i = 0; i < data.length; i += 4) {
              const d = Math.max(Math.abs(data[i] - g.ref.data[i]), Math.abs(data[i + 1] - g.ref.data[i + 1]), Math.abs(data[i + 2] - g.ref.data[i + 2]))
              if (d) { px++; max = Math.max(max, d); rows.add(Math.floor(i / 4 / w)); if (d >= 4 && samples.length < 10) samples.push({ x: (i / 4) % w, y: Math.floor(i / 4 / w), ref: [g.ref.data[i], g.ref.data[i + 1], g.ref.data[i + 2]], now: [data[i], data[i + 1], data[i + 2]], left: [data[i - 4], data[i - 3], data[i - 2]], right: [data[i + 4], data[i + 5], data[i + 6]] }) }
            }
            const rs = [...rows].sort((a, b) => a - b)
            diff = { px, max, rows: rs.length, firstRow: rs[0], lastRow: rs.at(-1), samples }
          }
          if (keep || !g.ref) g.ref = { w, h, data }
          return { top: r.top, docTop: r.top + scrollY, scrollY, dev: [x, y, w, h], frac: r.top * dpr - y, diff }
        }, shot, TARGET, Boolean(c.ref))
        let dom = null
        if (c.dom !== undefined) dom = await page.evaluate((id, off) => {
          const el = document.querySelector('[data-ec-target="' + id + '"]')
          const y = el.getBoundingClientRect().top - off
          const hits = []
          for (const e of document.querySelectorAll('body *')) {
            const r = e.getBoundingClientRect()
            if (r.top <= y + 3 && r.bottom >= y - 3 && r.width > 0) hits.push((e.tagName + '.' + e.className + '[' + (e.getAttribute('data-ec-target') ?? '') + ']').slice(0, 60) + ' ' + [r.left, r.top + scrollY, r.right, r.bottom + scrollY].map(v => +v.toFixed(3)).join(','))
          }
          return { y: y + scrollY, hits }
        }, TARGET, c.dom)
        if (c.evalJs) console.log('EVAL ' + JSON.stringify(await page.evaluate(c.evalJs)))
        let copy = null
        if (COPY) {
          await page.evaluate((s) => globalThis.__elementCapture.storeTruth(s), shot)
          await page.evaluate((id) => globalThis.__elementCapture.capture(id, 'shipped', false), TARGET)
          const row = await page.evaluate((id) => globalThis.__elementCapture.compare(id), TARGET)
          await page.evaluate(() => globalThis.__elementCapture.release())
          copy = { px: row.pixels, max: row.maxDelta, tr: row.translucent, unshown: row.unshown, mismatch: row.boxMismatch }
          if (row.evidence && env.EVIDENCE) writeFileSync(path.join(OUT, win + '-' + JSON.stringify(c).replace(/\W+/g, '_') + '.png'), Buffer.from(row.evidence, 'base64'))
        }
        const line = { win, ...c, ...info, copy, dom }
        results.push(line)
        console.log('ROW ' + JSON.stringify(line))
      }
      await page.close()
    } finally { await browser.close() }
  }
} finally { await server.close() }
writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1))
