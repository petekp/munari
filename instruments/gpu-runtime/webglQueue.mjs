// WebGL queue probe — how many frames of GPU work a three.js root on WebGL leaves
// unfinished, measured with fences, on a fast and a slow GL (decisions.md #116).
//
// #116 bounds the frames a WebGPU canvas queues, because Chrome lets a WebGPU page
// submit work every display refresh whatever the GPU's progress: on SwiftShader the
// logo scene had up to 109 submissions unfinished. The three.js binding counts only
// WebGPU roots. This probe asks whether a WebGL root piles work up the same way.
//
// The page hides `navigator.gpu`, so each root falls back to WebGL. After each
// animation frame in which the page drew, it inserts a fence into each WebGL2 context
// the page made, and on every animation frame it counts the fences not yet signalled:
// the frames the page drew that the GPU has not finished. It also records the longest gap between animation frames,
// which is how long the main thread or Chrome's frame scheduling held the page.
//
//   GL=swiftshader|default   SwiftShader through ANGLE, or the machine's GL
//   SCENES=optics,crystal    lab scenes, each with softwareRendering="allow"
//   SECONDS=6                recording time per scene
//   COST=1                   instead of fencing, time the fence calls the page makes
//                            itself (fenceSync, flush, getSyncParameter, deleteSync),
//                            which on a three.js root are the pacing's own (#116)
//
// A diagnostic: it reports and does not fail.

import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { requireChrome } from '../findChrome.mjs'

const ROOT = path.resolve(import.meta.dirname, '../..')
const GL = process.env.GL ?? 'swiftshader'
const SCENES = (process.env.SCENES ?? 'optics,crystal').split(',')
const SECONDS = Number(process.env.SECONDS ?? 6)
const COST = process.env.COST === '1'

function recordQueue(cost) {
  delete Navigator.prototype.gpu
  const contexts = new Set()
  const getContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const context = getContext.call(this, kind, ...rest)
    if (kind === 'webgl2' && context) contexts.add(context)
    return context
  }
  const queue = { frames: 0, maxUnfinished: 0, unfinished: [], gaps: [], draws: 0, recording: false, fenceMs: [], fenceCalls: 0, frameFenceMs: 0 }
  if (cost) {
    for (const name of ['fenceSync', 'flush', 'getSyncParameter', 'deleteSync']) {
      const original = WebGL2RenderingContext.prototype[name]
      WebGL2RenderingContext.prototype[name] = function (...args) {
        if (!queue.recording) return original.apply(this, args)
        const start = performance.now()
        try { return original.apply(this, args) } finally { queue.frameFenceMs += performance.now() - start; queue.fenceCalls++ }
      }
    }
  }
  window.__webglQueue = queue
  const fences = new Map()
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
    const original = WebGL2RenderingContext.prototype[name]
    WebGL2RenderingContext.prototype[name] = function (...args) {
      if (queue.recording) queue.draws++
      return original.apply(this, args)
    }
  }
  let last = null
  let drawsAtLastTick = 0
  const tick = (now) => {
    if (queue.recording) {
      queue.frames++
      if (last !== null) queue.gaps.push(now - last)
      queue.fenceMs.push(queue.frameFenceMs)
      queue.frameFenceMs = 0
      const drew = queue.draws > drawsAtLastTick
      drawsAtLastTick = queue.draws
      for (const gl of cost ? [] : contexts) {
        if (gl.isContextLost()) continue
        const list = fences.get(gl) ?? []
        const pending = list.filter((sync) => {
          if (gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED) return true
          gl.deleteSync(sync)
          return false
        })
        const sync = drew ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null
        if (sync) {
          pending.push(sync)
          gl.flush()
        }
        fences.set(gl, pending)
        queue.maxUnfinished = Math.max(queue.maxUnfinished, pending.length)
        queue.unfinished.push(pending.length)
      }
    }
    last = now
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

const args = ['--enable-features=CanvasDrawElement', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']
if (GL === 'swiftshader') args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader')
const browser = await puppeteer.launch({ executablePath: requireChrome(), headless: true, args })
const server = await createServer({ root: path.join(ROOT, 'apps/lab'), logLevel: 'warn', server: { host: '127.0.0.1', port: 0, fs: { allow: [ROOT] } } })
await server.listen()
try {
  const port = server.httpServer.address().port
  for (const scene of SCENES) {
    const page = await browser.newPage()
    await page.setViewport({ width: 1200, height: 820, deviceScaleFactor: 1 })
    await page.evaluateOnNewDocument(recordQueue, COST)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`http://127.0.0.1:${port}/?scene=${scene}&bare`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__webglQueue && document.querySelector('canvas'), { timeout: 30_000 })
    if (scene !== 'home' && await page.$('.home-page')) throw new Error(`SCENES names ${scene}, which is no lab scene; the lab showed its home page`)
    await new Promise((resolve) => setTimeout(resolve, 3000))
    await page.evaluate(() => { window.__webglQueue.recording = true })
    await new Promise((resolve) => setTimeout(resolve, SECONDS * 1000))
    const result = await page.evaluate(() => {
      const q = window.__webglQueue
      q.recording = false
      const sorted = [...q.unfinished].sort((a, b) => a - b)
      const gaps = [...q.gaps].sort((a, b) => b - a)
      const fence = [...q.fenceMs].sort((a, b) => a - b)
      const fenceCost = { calls: q.fenceCalls, meanMsPerFrame: +(q.fenceMs.reduce((a, b) => a + b, 0) / Math.max(1, q.fenceMs.length)).toFixed(4), p99MsPerFrame: +(fence[Math.floor(fence.length * 0.99)] ?? 0).toFixed(3), maxMs: +(fence.at(-1) ?? 0).toFixed(3) }
      return { fenceCost, frames: q.frames, draws: q.draws, maxUnfinished: q.maxUnfinished, medianUnfinished: sorted[Math.floor(sorted.length / 2)] ?? null, framesOverTwo: q.unfinished.filter((n) => n > 2).length, longestGapsMs: gaps.slice(0, 3).map(Math.round), medianGapMs: Math.round(gaps[Math.floor(gaps.length / 2)] ?? 0), webgpu: 'gpu' in navigator }
    })
    console.log(`${GL} ${scene}: ${JSON.stringify(result)}${errors.length ? ` errors: ${errors.slice(0, 2).join(' | ')}` : ''}`)
    await page.close()
  }
} finally {
  await browser.close()
  await server.close()
}
