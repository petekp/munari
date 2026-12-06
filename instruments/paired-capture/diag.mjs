// Diagnostic only (do not merge): stage timings of the postcard lamp's opening.
import os from 'node:os'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { requireChrome } from '../findChrome.mjs'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const LIMIT_MS = Number(process.env.DIAG_LIMIT_MS ?? 150_000)
console.log('cpus', os.cpus().length, os.cpus()[0]?.model, 'mem', Math.round(os.totalmem() / 1e9) + 'G')

const lampMarker = 'const checkOpening = () => {'
const lampProbe = `window.__lampTerms = () => ({ fonts: document.fonts.status === 'loaded', layout: pass.layoutCurrent(), headline: headlineReady, bulbRenderer: !!state.bulb.renderer, backdrop: !!state.bulb.backdrop?.ready(), shadowPipes: wait.building(), bulbPipes: state.bulb.wait?.building() ?? null });`
const probePlugin = {
  name: 'lamp-probe',
  enforce: 'pre',
  transform(code, id) {
    if (!id.split('?')[0].endsWith('/scenes/light/LightLamp.tsx')) return null
    if (!code.includes(lampMarker)) throw new Error('lamp marker missing')
    return code.replace(lampMarker, () => lampProbe + lampMarker)
  },
}
const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 }, plugins: [probePlugin] })
await server.listen()
const base = `http://localhost:${server.httpServer.address().port}/`

const instrument = () => {
  const log = { gpu: {}, async: [], long: [], workers: [], terms: [], frames: [], marks: [] }
  window.__diag = log
  const now = () => Math.round(performance.now())
  const add = (key, ms) => { const e = log.gpu[key] ??= { n: 0, ms: 0, max: 0 }; e.n++; e.ms += ms; e.max = Math.max(e.max, ms) }
  const wrapSync = (proto, name) => {
    const original = proto?.[name]
    if (!original) return
    proto[name] = function (...args) { const t = performance.now(); try { return original.apply(this, args) } finally { add(name, performance.now() - t) } }
  }
  const wrapAsync = (proto, name) => {
    const original = proto?.[name]
    if (!original) return
    proto[name] = function (...args) {
      const start = now()
      const label = args[0]?.label || args[0]?.vertex?.entryPoint || ''
      const promise = original.apply(this, args)
      promise.then(() => log.async.push([name, label, start, now()]), () => log.async.push([name + ':failed', label, start, now()]))
      return promise
    }
  }
  log.copies = []
  if (typeof GPUQueue !== 'undefined') {
    const copy = GPUQueue.prototype.copyExternalImageToTexture
    GPUQueue.prototype.copyExternalImageToTexture = function (source, destination, size) {
      const start = now()
      const t = performance.now()
      try { return copy.call(this, source, destination, size) } finally {
        const s = source.source
        log.copies.push([start, Math.round(performance.now() - t), s?.constructor?.name, s?.width ?? s?.videoWidth, s?.height ?? s?.videoHeight, destination.texture?.label || destination.texture?.format, destination.texture?.width + 'x' + destination.texture?.height])
      }
    }
    const submit = GPUQueue.prototype.submit
    GPUQueue.prototype.submit = function (...args) {
      const start = now()
      const result = submit.apply(this, args)
      if (log.done.length < 400 && start % 2 === 0) this.onSubmittedWorkDone().then(() => log.done.push([start, now() - start]))
      return result
    }
  }
  log.done = []
  if (typeof GPUDevice !== 'undefined') {
    for (const name of ['createShaderModule', 'createRenderPipeline', 'createComputePipeline', 'createTexture', 'createBindGroup']) wrapSync(GPUDevice.prototype, name)
    for (const name of ['createRenderPipelineAsync', 'createComputePipelineAsync']) wrapAsync(GPUDevice.prototype, name)
    wrapAsync(GPUAdapter.prototype, 'requestDevice')
    for (const name of ['writeTexture', 'writeBuffer']) wrapSync(GPUQueue.prototype, name)
  }
  wrapAsync(GPU.prototype, 'requestAdapter')
  new PerformanceObserver(list => { for (const e of list.getEntries()) log.long.push([Math.round(e.startTime), Math.round(e.duration)]) }).observe({ entryTypes: ['longtask'] })
  const NativeWorker = window.Worker
  window.Worker = class extends NativeWorker {
    constructor(...args) {
      super(...args)
      const start = now()
      log.workers.push(['created', start, String(args[0]).split('/').pop()])
      this.addEventListener('message', () => log.workers.push(['message', now(), String(args[0]).split('/').pop()]), { once: true })
    }
  }
  const tick = t => { log.frames.push(Math.round(t)); requestAnimationFrame(tick) }
  requestAnimationFrame(tick)
  let previous = ''
  setInterval(() => {
    const terms = window.__lampTerms?.()
    const text = JSON.stringify(terms)
    if (text !== previous) { previous = text; log.terms.push([now(), terms]) }
  }, 25)
}

async function load(index, profile) {
  const browser = await puppeteer.launch({ executablePath: requireChrome(), headless: true, args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement'] })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(String(e).slice(0, 200)))
    page.on('console', m => { if (['error', 'warning'].includes(m.type())) errors.push(m.type() + ': ' + m.text().slice(0, 200)) })
    await page.setViewport({ width: 390, height: 850, deviceScaleFactor: 1 })
    await page.evaluateOnNewDocument(instrument)
    const cdp = await page.createCDPSession()
    if (profile) {
      await cdp.send('Profiler.enable')
      await cdp.send('Profiler.setSamplingInterval', { interval: 1000 })
      await cdp.send('Profiler.start')
    }
    const url = new URL(base)
    url.search = new URLSearchParams({ scene: 'postcard', framed: '' })
    const t0 = Date.now()
    await page.goto(url.href, { waitUntil: 'networkidle0', timeout: LIMIT_MS })
    const tGoto = Date.now() - t0
    let outcome = 'timeout'
    let readyAt = null
    while (Date.now() - t0 < LIMIT_MS) {
      const s = await page.evaluate(() => ({ ready: document.querySelector('.light-page')?.dataset.pageReady ?? null, live: !!document.querySelector('[data-api-live] .postcard-addr input'), now: Math.round(performance.now()) }))
      if (s.ready) { outcome = s.live ? 'enhanced' : 'native'; readyAt = s.now; break }
      await new Promise(r => setTimeout(r, 500))
    }
    let top = null
    if (profile) {
      const { profile: p } = await cdp.send('Profiler.stop')
      const self = new Map()
      const byId = new Map(p.nodes.map(n => [n.id, n]))
      const dt = p.timeDeltas
      p.samples.forEach((id, i) => {
        const f = byId.get(id).callFrame
        const key = (f.functionName || '(anon)') + ' ' + f.url.replace(base, '/').replace(/\?.*/, '') + ':' + f.lineNumber
        self.set(key, (self.get(key) ?? 0) + (dt[i] ?? 0) / 1000)
      })
      top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => Math.round(v) + 'ms ' + k)
    }
    const log = await page.evaluate(() => window.__diag)
    const frames = log.frames
    const perSecond = {}
    for (const f of frames) perSecond[Math.floor(f / 1000)] = (perSecond[Math.floor(f / 1000)] ?? 0) + 1
    const gpu = Object.fromEntries(Object.entries(log.gpu).map(([k, v]) => [k, `n=${v.n} total=${Math.round(v.ms)}ms max=${Math.round(v.max)}ms`]))
    console.log('=== load', index, profile ? '(profiled)' : '', JSON.stringify({ outcome, readyAtMs: readyAt, tGoto, frames: frames.length, fpsBySecond: perSecond, errors: errors.slice(0, 5) }))
    console.log('gpu sync calls', JSON.stringify(gpu, null, 1))
    console.log('async', JSON.stringify(log.async))
    console.log('copies [start,ms,source,w,h,dest,destSize]', JSON.stringify(log.copies))
    console.log('submit->done latency [start,ms] (sampled)', JSON.stringify(log.done.filter((_, i) => i % 3 === 0)))
    console.log('workers', JSON.stringify(log.workers))
    console.log('long tasks (start,dur)', JSON.stringify(log.long))
    console.log('terms', JSON.stringify(log.terms))
    if (top) console.log('profile top self time\n' + top.join('\n'))
  } finally {
    await browser.close()
  }
}

for (let i = 0; i < Number(process.env.DIAG_LOADS ?? 3); i++) await load(i, i === 1)
await server.close()
