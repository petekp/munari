// Throwaway diagnostic (never merged): which moment does a liftoff recording's
// pre-clock image show? A phase strip painted from document start names it.
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { createScreencastRecorder } from '../screencastRecording.ts'
import { createBrowserDecoder } from '../screencastDecoder.ts'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { installPresenterLog } from './presenterLog.ts'
import { findChrome } from '../findChrome.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const ITER = Number(process.env.ITER ?? 8)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function phaseStrip() {
  const cell = 8
  const strip = document.createElement('canvas')
  strip.width = 8 * cell
  strip.height = cell
  strip.style.cssText = 'position:fixed;left:2px;top:40px;width:' + strip.width + 'px;height:' + cell + 'px;z-index:2147483647;pointer-events:none'
  const ink = strip.getContext('2d')
  const set = (phase) => {
    for (let i = 0; i < 8; i++) {
      ink.fillStyle = i === 0 || i === 7 ? '#fff' : (phase >>> (i - 1)) & 1 ? '#fff' : '#000'
      ink.fillRect(i * cell, 0, cell, cell)
    }
    window.__phase = phase
  }
  window.__setPhase = set
  set(1)
  const attach = () => {
    document.documentElement.append(strip)
    const mo = new MutationObserver(() => {
      if (window.__phase === 1 && document.querySelector('.l14-card')) { set(2); mo.disconnect() }
    })
    mo.observe(document.documentElement, { childList: true, subtree: true })
  }
  if (document.documentElement) attach()
  else document.addEventListener('DOMContentLoaded', attach)
}

async function once(browser, baseUrl, mode, query, iter) {
  const marks = []
  const page = await browser.newPage()
  const mark = async (name, phase) => {
    if (phase !== undefined) await page.evaluate((p) => window.__setPhase(p), phase)
    marks.push([name, Date.now()])
  }
  await page.evaluateOnNewDocument(phaseStrip)
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 })
  marks.push(['goto', Date.now()])
  await page.goto(baseUrl + '/?scene=flight&bare=1' + query, { waitUntil: 'load' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForSelector('.l14-card')
  await mark('card', 3)
  await sleep(250)
  await page.click('.l14-slot:first-child .l14-note')
  await page.keyboard.type('hello')
  await mark('typed', 4)
  const geom = await page.evaluate(() => {
    const card = document.querySelector('.l14-slot .l14-card')
    const foot = card.querySelector('.l14-foot')
    const cr = card.getBoundingClientRect(); const fr = foot.getBoundingClientRect()
    return { cx: cr.left + cr.width * 0.5, cy: cr.top + 28,
      cardRect: { x: cr.left + cr.width * 0.55, y: fr.top - 18, w: 60, h: 10 },
      shadowRect: { x: cr.left + 20, y: cr.bottom + 1, w: cr.width - 40, h: 4 } }
  })
  for (const r of [geom.cardRect, geom.shadowRect, geom.cardRect]) {
    await page.screenshot({ encoding: 'base64', clip: { x: r.x, y: r.y, width: r.w, height: r.h } })
  }
  await mark('shots', 5)
  await page.mouse.move(geom.cx, geom.cy)
  await page.waitForFunction(() => { const d = document.querySelector('.l14-slot .l14-del'); return d && parseFloat(getComputedStyle(d).opacity) >= 0.99 }, { timeout: 5000 })
  await mark('hovered', 6)
  const rec = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1 })
  await rec.start()
  await mark('started')
  await page.evaluate(installPresenterLog)
  await page.waitForFunction(() => window.__flightPresenters.first('page') !== null, { timeout: 10000 })
  const pressFrame = await page.evaluate(() => window.__screencastClock.current())
  await page.mouse.down()
  await mark('down')
  await page.waitForFunction(() => window.__flightPresenters.first('canvas') !== null, { timeout: 10000 })
  const firstCanvas = await page.evaluate(() => window.__flightPresenters.first('canvas'))
  const cap = await rec.stop({ throughPageFrame: firstCanvas, timeoutMs: 2000 })
  await mark('stopped')
  const presenters = new Map(await page.evaluate(() => window.__flightPresenters.stop()))
  const dec = await page.evaluateHandle(createBrowserDecoder)
  const rows = []
  for (const f of cap.frames) {
    const m = await dec.evaluate(async (w, data, ctx) => {
      const img = await w.decode(data, 'png')
      const sx = img.width / window.innerWidth, sy = img.height / window.innerHeight
      const box = (rect) => {
        const x0 = Math.floor(rect.x * sx), y0 = Math.floor(rect.y * sy)
        const ww = Math.max(1, Math.floor(rect.w * sx)), hh = Math.max(1, Math.floor(rect.h * sy))
        const d = img.ctx.getImageData(x0, y0, ww, hh).data
        let s = 0; for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
        return Number((s / (ww * hh)).toFixed(1))
      }
      const bits = []
      for (let i = 0; i < 8; i++) bits.push(img.ctx.getImageData(Math.round((2 + i * 8 + 4) * sx), Math.round((40 + 4) * sy), 1, 1).data[0] > 127 ? 1 : 0)
      let phase = null
      if (bits[0] === 1 && bits[7] === 1) { phase = 0; for (let i = 0; i < 6; i++) phase |= bits[i + 1] << i }
      let thumb = null
      const pageFrame = w.pageFrame(img)
      if (pageFrame === null) {
        const c = document.createElement('canvas'); c.width = 320; c.height = Math.round(320 * img.height / img.width)
        c.getContext('2d').drawImage(img.ctx.canvas, 0, 0, c.width, c.height)
        thumb = c.toDataURL('image/png').slice('data:image/png;base64,'.length)
      }
      return { w: img.width, h: img.height, pageFrame, phase, card: box(ctx.cardRect), strip: box(ctx.shadowRect), thumb }
    }, f.data, { cardRect: geom.cardRect, shadowRect: geom.shadowRect })
    const { thumb, ...rest } = m
    rows.push({ i: f.index, t: Math.round(f.t) - marks[0][1], ...rest, presenter: m.pageFrame === null ? null : presenters.get(m.pageFrame) ?? null })
    if (thumb) console.log('DIAG-THUMB ' + mode + ' ' + iter + ' ' + f.index + ' ' + thumb)
  }
  await dec.dispose()
  await rec.dispose()
  await page.close()
  console.log('DIAG ' + JSON.stringify({ mode, iter, pressFrame, firstCanvas, marks: marks.map(([n, t]) => [n, t - marks[0][1]]), rows }))
}

const server = await createServer({ root: path.join(repoRoot, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 } })
await server.listen()
const port = server.config.server.port ?? server.httpServer.address().port
const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: [...WEBGPU_CHROME_ARGS, '--window-size=1280,900'] })
try {
  for (let i = 0; i < ITER; i++) {
    await once(browser, 'http://localhost:' + port, 'native', '', i)
    await once(browser, 'http://localhost:' + port, 'snapdom', '&capture=snapdom', i)
  }
} finally {
  await browser.close()
  await server.close()
}
