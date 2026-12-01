// M2 Hardware Chrome verification runner for `@petepetrash/munari/gpu` external
// video bindings (`importExternalTexture`). Verifies live playback with 0 explicit
// video copies, orientation/crop/color parity vs `copyExternalImageToTexture`,
// source changes & fallbacks, binding-kind coexistence, and reflection pass reuse.

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const filmFsPath = path.join(repoRoot, 'apps', 'lab', 'src', 'scenes', 'genie', 'film.mp4')

const chromePath = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
]
  .filter(Boolean)
  .find(existsSync)

assert.ok(chromePath, 'Chrome executable is required (set CHROME_PATH)')
assert.ok(existsSync(filmFsPath), `Missing film asset at ${filmFsPath}`)

const DPR = 1
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const strict = process.env.STRICT_CAPABILITY === '1'

const EXT_BOX = { x: 24, y: 24, w: 320, h: 180 }
const COPY_BOX = { x: 368, y: 24, w: 320, h: 180 }
const BLEND_BOX = { x: 24, y: 228, w: 320, h: 180 }
const RIGHT_BOX = { x: 368, y: 228, w: 320, h: 180 }

async function sampleBoxGrid(page, box) {
  const b64 = await page.screenshot({ encoding: 'base64' })
  return page.evaluate(
    async ({ base64, rect }) => {
      const img = new Image()
      img.src = `data:image/png;base64,${base64}`
      await new Promise((resolve, reject) => {
        img.onload = resolve
        img.onerror = reject
      })
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const samples = []
      for (let gy = 0; gy < 5; gy++) {
        for (let gx = 0; gx < 5; gx++) {
          const sx = Math.round(rect.x + rect.w * (0.15 + gx * 0.175))
          const sy = Math.round(rect.y + rect.h * (0.15 + gy * 0.175))
          const d = ctx.getImageData(sx, sy, 1, 1).data
          samples.push([d[0], d[1], d[2], d[3]])
        }
      }
      return samples
    },
    { base64: b64, rect: box },
  )
}

async function sampleCardPair(page) {
  const b64 = await page.screenshot({ encoding: 'base64' })
  return page.evaluate(
    async ({ base64, extRect, copyRect }) => {
      const img = new Image()
      img.src = `data:image/png;base64,${base64}`
      await new Promise((resolve, reject) => {
        img.onload = resolve
        img.onerror = reject
      })
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const readGrid = (rect) => {
        const out = []
        for (let gy = 0; gy < 5; gy++) {
          for (let gx = 0; gx < 5; gx++) {
            const sx = Math.round(rect.x + rect.w * (0.15 + gx * 0.175))
            const sy = Math.round(rect.y + rect.h * (0.15 + gy * 0.175))
            const d = ctx.getImageData(sx, sy, 1, 1).data
            out.push([d[0], d[1], d[2], d[3]])
          }
        }
        return out
      }
      return { ext: readGrid(extRect), copy: readGrid(copyRect) }
    },
    { base64: b64, extRect: EXT_BOX, copyRect: COPY_BOX },
  )
}

function compareGrids(a, b) {
  let maxDiff = 0
  let sumDiff = 0
  for (let i = 0; i < a.length; i++) {
    for (let ch = 0; ch < 3; ch++) {
      const diff = Math.abs(a[i][ch] - b[i][ch])
      if (diff > maxDiff) maxDiff = diff
      sumDiff += diff
    }
  }
  return { maxDiff, meanDiff: Number((sumDiff / (a.length * 3)).toFixed(2)) }
}

function maxDeltaAcrossGrids(a, b) {
  let maxDiff = 0
  let meanSum = 0
  for (let i = 0; i < a.length; i++) {
    for (let ch = 0; ch < 3; ch++) {
      const d = Math.abs(a[i][ch] - b[i][ch])
      if (d > maxDiff) maxDiff = d
      meanSum += d
    }
  }
  return { maxDiff, meanDiff: Number((meanSum / (a.length * 3)).toFixed(2)) }
}

const server = await createServer({
  root: labRoot,
  logLevel: 'silent',
  server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
  plugins: [
    {
      name: 'ext-video-probe-html',
      configureServer(vite) {
        vite.middlewares.use('/favicon.ico', (_req, res) => {
          res.statusCode = 204
          res.end()
        })
        vite.middlewares.use('/__ext-video-probe__.html', async (req, res, next) => {
          try {
            const rawHtml = `<!doctype html><html><body style="margin:0;background:#111"><div id="root"></div><script type="module" src="/@fs/${here}/externalVideoFixture.tsx"></script></body></html>`
            const transformed = await vite.transformIndexHtml(req.originalUrl ?? '/__ext-video-probe__.html', rawHtml)
            res.setHeader('content-type', 'text/html')
            res.end(transformed)
          } catch (err) {
            next(err)
          }
        })
      },
    },
  ],
})

await server.listen()
const port = server.httpServer.address().port
const baseUrl = `http://127.0.0.1:${port}`
const filmParam = encodeURIComponent(`/@fs/${filmFsPath}`)

const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  args: [
    ...WEBGPU_CHROME_ARGS,
    '--enable-features=CanvasDrawElement',
    '--ignore-gpu-blocklist',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    ...(process.env.CI ? ['--no-sandbox'] : []),
  ],
})

try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e)}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  await page.setViewport({ width: 800, height: 460, deviceScaleFactor: DPR })
  await page.goto(`${baseUrl}/__ext-video-probe__.html?film=${filmParam}`, { waitUntil: 'load' })
  await page.waitForFunction(() => Boolean(window.__extVideoProbe?.getStats().ready), { timeout: 15_000 })

  const capStats = await page.evaluate(() => window.__extVideoProbe.getStats())
  if (strict) {
    assert.equal(capStats.isFallbackAdapter, false, 'STRICT_CAPABILITY=1 requires hardware WebGPU adapter')
  }

  // 1. Playing video produces changing pixels with 0 app-managed HTMLVideoElement copies.
  const firstFrameMs = await page.evaluate(async () => {
    window.__extVideoProbe.resetCounters()
    return await window.__extVideoProbe.playA()
  })
  const gpuPassTiming = await page.evaluate(() => window.__extVideoProbe.sampleGpuPassMs(350))
  const playShot1 = await sampleBoxGrid(page, EXT_BOX)
  await sleep(450)
  const playShot2 = await sampleBoxGrid(page, EXT_BOX)
  const playDiff = maxDeltaAcrossGrids(playShot1, playShot2)
  const playStats = await page.evaluate(() => window.__extVideoProbe.getStats())
  assert.equal(playStats.counters.videoCopyCalls, 0, `expected 0 app video copies during playback, got ${playStats.counters.videoCopyCalls}`)
  assert.ok(playStats.counters.externalImportCalls > 0, 'expected importExternalTexture calls during playback')
  assert.ok(playDiff.maxDiff >= 12, `expected playing video pixels to change, got maxDiff=${playDiff.maxDiff}`)

  // 2. Coexisting ordinary 2D DynamicTextureSlot at the same binding index (5) renders solid #10b981.
  const coexistGrid = await sampleBoxGrid(page, RIGHT_BOX)
  assert.ok(Math.abs(coexistGrid[12][0] - 16) <= 2 && Math.abs(coexistGrid[12][1] - 185) <= 2 && Math.abs(coexistGrid[12][2] - 129) <= 2,
    `expected ordinary 2D DynamicTextureSlot at binding 5 to render #10b981, got ${JSON.stringify(coexistGrid[12])}`)

  // 3. Orientation, crop, and color parity against copyExternalImageToTexture on the same paused frame.
  await page.evaluate(async () => {
    await window.__extVideoProbe.pausePairAt(1.2)
    window.__extVideoProbe.setCrop({ uMin: 0, vMin: 0, uMax: 1, vMax: 1 }, false)
  })
  await sleep(140)
  const fullPair = await sampleCardPair(page)
  const fullParity = compareGrids(fullPair.ext, fullPair.copy)
  assert.ok(fullParity.maxDiff <= 8 && fullParity.meanDiff <= 3,
    `full-frame color/orientation mismatch vs copy path: maxDiff=${fullParity.maxDiff}, meanDiff=${fullParity.meanDiff}`)

  await page.evaluate(() => {
    window.__extVideoProbe.setCrop({ uMin: 0.15, vMin: 0.1, uMax: 0.85, vMax: 0.9 }, false)
  })
  await sleep(140)
  const cropPair = await sampleCardPair(page)
  const cropParity = compareGrids(cropPair.ext, cropPair.copy)
  assert.ok(cropParity.maxDiff <= 8 && cropParity.meanDiff <= 3,
    `cropped color/orientation mismatch vs copy path: maxDiff=${cropParity.maxDiff}, meanDiff=${cropParity.meanDiff}`)

  // Deliberate Y-flip control proves orientation check catches flipped video sampling.
  await page.evaluate(() => {
    window.__extVideoProbe.setCrop({ uMin: 0, vMin: 0, uMax: 1, vMax: 1 }, true)
  })
  await sleep(140)
  const flippedPair = await sampleCardPair(page)
  const flippedDelta = compareGrids(flippedPair.ext, flippedPair.copy)
  assert.ok(flippedDelta.maxDiff >= 25, `deliberate Y-flip fault did not trigger parity failure: maxDiff=${flippedDelta.maxDiff}`)

  await page.evaluate(() => {
    window.__extVideoProbe.setCrop({ uMin: 0, vMin: 0, uMax: 1, vMax: 1 }, false)
  })
  await sleep(100)

  // 4. Unavailable frames, poster fallbacks (explicit driver + built-in VideoFrame), and source swap.
  await page.evaluate(() => window.__extVideoProbe.setSourceMode('null'))
  await sleep(140)
  const nullExt = await sampleBoxGrid(page, EXT_BOX)
  const nullBlend = await sampleBoxGrid(page, BLEND_BOX)
  assert.ok(Math.abs(nullExt[12][0] - 232) <= 2 && Math.abs(nullExt[12][1] - 93) <= 2 && Math.abs(nullExt[12][2] - 4) <= 2,
    `expected explicit fallback poster #e85d04 when source=null, got ${JSON.stringify(nullExt[12])}`)
  assert.ok(Math.abs(nullBlend[12][0] - 14) <= 2 && Math.abs(nullBlend[12][1] - 165) <= 2 && Math.abs(nullBlend[12][2] - 233) <= 2,
    `expected omitted-fallback card to render teal poster #0ea5e9 via 2x2 VideoFrame fallback, got ${JSON.stringify(nullBlend[12])}`)

  await page.evaluate(() => window.__extVideoProbe.setSourceMode('unready'))
  await sleep(120)
  const unreadyExt = await sampleBoxGrid(page, EXT_BOX)
  assert.ok(Math.abs(unreadyExt[12][0] - 232) <= 2 && Math.abs(unreadyExt[12][1] - 93) <= 2,
    `expected explicit fallback poster when video.readyState === 0, got ${JSON.stringify(unreadyExt[12])}`)

  // Source change A (0.2s) -> B (3.2s) changes rendered pixels cleanly.
  await page.evaluate(() => window.__extVideoProbe.setSourceMode('A', 0.2))
  await sleep(140)
  const frameA = await sampleBoxGrid(page, EXT_BOX)
  await page.evaluate(() => window.__extVideoProbe.setSourceMode('B', 3.2))
  await sleep(140)
  const frameB = await sampleBoxGrid(page, EXT_BOX)
  const swapDiff = maxDeltaAcrossGrids(frameA, frameB)
  assert.ok(swapDiff.maxDiff >= 15, `expected video source swap to change rendered frame, got maxDiff=${swapDiff.maxDiff}`)

  // Clearing src drops into the #e85d04 poster fallback, then reloading recovers exact parity at t=2.0s.
  await page.evaluate(() => window.__extVideoProbe.clearVideoSrc())
  await sleep(140)
  const clearedPoster = await sampleBoxGrid(page, EXT_BOX)
  assert.ok(Math.abs(clearedPoster[12][0] - 232) <= 2 && Math.abs(clearedPoster[12][1] - 93) <= 2 && Math.abs(clearedPoster[12][2] - 4) <= 2,
    `expected poster fallback #e85d04 after clearing src, got ${JSON.stringify(clearedPoster[12])}`)

  await page.evaluate(() => window.__extVideoProbe.reloadVideoSrc(2.0))
  await sleep(140)
  const reloadedPair = await sampleCardPair(page)
  const reloadParity = compareGrids(reloadedPair.ext, reloadedPair.copy)
  assert.ok(reloadParity.maxDiff <= 8 && reloadParity.meanDiff <= 3,
    `reloaded video frame mismatch vs copy reference at t=2.0s: maxDiff=${reloadParity.maxDiff}, meanDiff=${reloadParity.meanDiff}`)

  // Measure readiness across a playing loop wrap and an explicit seek.
  const loopSeekStats = await page.evaluate(() => window.__extVideoProbe.measureLoopAndSeek())
  assert.equal(loopSeekStats.sawLoopWrap, true, 'expected video playback to wrap across loop boundary')

  // 5. Separately scheduled caller reflection pass on renderer.device using importExternalTexture.
  await page.evaluate(async () => {
    window.__extVideoProbe.resetCounters()
    await window.__extVideoProbe.setSourceMode('A', 1.2)
    const ok = await window.__extVideoProbe.showReflectionPass()
    if (!ok) throw new Error('Scheduled reflection pass failed')
  })
  await sleep(140)
  const reflectionSample = await sampleBoxGrid(page, RIGHT_BOX)
  const reflParity = compareGrids(reflectionSample, fullPair.copy)
  assert.ok(reflParity.maxDiff <= 14 && reflParity.meanDiff <= 5,
    `scheduled reflection pass mismatch vs reference frame: maxDiff=${reflParity.maxDiff}, meanDiff=${reflParity.meanDiff}`)

  const finalStats = await page.evaluate(() => window.__extVideoProbe.getStats())
  assert.equal(finalStats.counters.videoCopyCalls, 0, `expected 0 app video copies in external-video/reflection flow, got ${finalStats.counters.videoCopyCalls}`)
  assert.ok(finalStats.counters.reflectionPassSubmits >= 1, 'expected reflection pass submission')
  assert.deepEqual(finalStats.validationErrors, [], `WebGPU validation errors: ${finalStats.validationErrors.join('; ')}`)
  assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`)

  console.log(JSON.stringify({
    probe: 'gpu-external-video',
    hardwareAdapter: !finalStats.isFallbackAdapter,
    firstFrameMs,
    gpuPassTiming,
    playDiff,
    fullParity,
    cropParity,
    flippedFaultMaxDiff: flippedDelta.maxDiff,
    swapDiff,
    reloadParity,
    loopSeekStats,
    reflectionParity: reflParity,
    counters: finalStats.counters,
    validationErrors: finalStats.validationErrors.length,
  }, null, 2))
} finally {
  await browser.close()
  await server.close()
}
