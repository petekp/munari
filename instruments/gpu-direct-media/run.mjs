// Browser pixel probe for `/gpu` direct media capture (`<img>`, `<video>`)
// with `CanvasDrawElement` disabled and no snapDOM installed (or with
// `--snapdom` to verify fallback to snapDOM and `<video>` direct media).
//
// Deliberate-fault checks:
//   DIRECT_MEDIA_FAULT=bad-fit node instruments/gpu-direct-media/run.mjs
//   DIRECT_MEDIA_FAULT=no-video-frames node instruments/gpu-direct-media/run.mjs
//   DIRECT_MEDIA_FAULT=no-media-box node instruments/gpu-direct-media/run.mjs

import assert from 'node:assert/strict'
import http from 'node:http'
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { findChrome, launchPixelChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import {
  FAULT_PATCHES,
  IMG_CASES,
  REFUSED_STYLES,
  assertMediaInteractionAndAx,
  captureBox,
  centerRgb,
  comparePixels,
  pixelAt,
  waitForFrames,
} from './helpers.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const DPR = 2
const FAULT = process.env.DIRECT_MEDIA_FAULT || null
const USE_SNAPDOM = process.argv.includes('--snapdom') || process.env.DIRECT_MEDIA_SNAPDOM === '1'
const IMG_ENGINE = USE_SNAPDOM ? 'snapdom' : 'direct-media'

if (FAULT && !Object.hasOwn(FAULT_PATCHES, FAULT)) {
  throw new Error(`Unknown DIRECT_MEDIA_FAULT=${FAULT}; known: ${Object.keys(FAULT_PATCHES).join(', ')}`)
}

const chromePath = findChrome()
assert.ok(chromePath, 'Chrome executable is required (set CHROME_PATH)')

const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const corsServer = http.createServer((req, res) => {
  const headers = req.url?.startsWith('/acao')
    ? { 'content-type': 'image/png', 'access-control-allow-origin': '*' }
    : { 'content-type': 'image/png' }
  res.writeHead(200, headers)
  res.end(png1x1)
})
await new Promise((resolve) => corsServer.listen(0, '127.0.0.1', resolve))
const corsPort = corsServer.address().port
const corsUrl = `http://127.0.0.1:${corsPort}/taint.png`
const corsAcaoUrl = `http://127.0.0.1:${corsPort}/acao.png`

const vite = await createServer({
  configFile: path.join(labRoot, 'vite.config.ts'),
  root: here,
  server: { host: '127.0.0.1', port: 0, strictPort: false, fs: { allow: [repoRoot] } },
  plugins: FAULT ? [sourcePatchPlugin(`fault:${FAULT}`, FAULT_PATCHES[FAULT])] : [],
  logLevel: 'silent',
})
await vite.listen()
const baseUrl = `http://127.0.0.1:${vite.httpServer.address().port}${USE_SNAPDOM ? '?snapdom=1' : ''}`

const browser = await launchPixelChrome(DPR, {
  executablePath: chromePath,
  headless: true,
  args: [
    ...WEBGPU_CHROME_ARGS,
    '--disable-features=CanvasDrawElement',
    '--ignore-gpu-blocklist',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ],
})

const failures = []
async function check(name, fn) {
  try {
    await fn()
    console.log(`✓ ${name}`)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    failures.push(`${name}: ${msg}`)
    console.log(`✗ ${name}: ${msg}`)
  }
}

async function waitForSwapExit(page) {
  await page.waitForFunction((useSnapdom) => {
    const s = window.__directMediaProbe.statusOf('swap')
    if (!s) return false
    return useSnapdom ? s.engine === 'snapdom' && s.presentation === 'scene' : s.supported === false && s.presentation === 'page'
  }, { timeout: 3_000 }, USE_SNAPDOM)
  const status = await page.evaluate(() => window.__directMediaProbe.statusOf('swap'))
  if (!USE_SNAPDOM) assert.notEqual(status.engine, 'direct-media')
}

async function checkBoxParity(page, id, setter) {
  const box = await page.evaluate((elId) => window.__directMediaProbe.boxOf(elId), id)
  await page.evaluate((s) => window.__directMediaProbe[s](false), setter)
  const key = id.replace('slot-', '')
  await page.waitForFunction((k) => window.__directMediaProbe.statusOf(k)?.presentation === 'page', { timeout: 5_000 }, key)
  await waitForFrames(page, 2)
  const pageShot = await captureBox(page, box, DPR)
  await page.evaluate((s) => window.__directMediaProbe[s](true), setter)
  await page.waitForFunction((k) => window.__directMediaProbe.statusOf(k)?.presentation === 'scene', { timeout: 5_000 }, key)
  await waitForFrames(page, 3)
  const status = await page.evaluate((k) => window.__directMediaProbe.statusOf(k), key)
  assert.equal(status.engine, IMG_ENGINE)
  const diff = comparePixels(pageShot, await captureBox(page, box, DPR))
  assert.ok(diff.over2 <= 2, `${id} mismatch: maxDiff=${diff.maxDiff} over2=${diff.over2}`)
  console.log(`    (maxDiff=${diff.maxDiff} over2=${diff.over2})`)
}

try {
  const page = await browser.newPage()
  await page.setViewport({ width: 1020, height: 780, deviceScaleFactor: DPR })
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  await page.goto(baseUrl, { waitUntil: 'load' })
  await page.waitForFunction(() => Boolean(window.__directMediaProbe), { timeout: 10_000 })

  const hasDrawElement = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype)
  const capSupported = await page.evaluate(() => window.__directMediaProbe.captureSupported())
  assert.equal(hasDrawElement, false, 'Expected CanvasDrawElement disabled')
  assert.equal(capSupported, USE_SNAPDOM, `Expected supportsCapture()=${USE_SNAPDOM}`)

  await page.waitForFunction((useSnapdom) => {
    const p = window.__directMediaProbe
    const html = p.statusOf('html')
    const htmlReady = useSnapdom ? html?.engine === 'snapdom' && html?.presentation === 'scene' : html?.reason === 'capture-unavailable'
    return p.statusOf('swap')?.presentation === 'scene' && p.statusOf('dyn')?.presentation === 'scene' &&
      p.statusOf('theme')?.presentation === 'scene' && p.statusOf('video')?.presentation === 'scene' && htmlReady
  }, { timeout: 10_000 }, USE_SNAPDOM)

  await check('non-media HTML handling', async () => {
    const htmlStatus = await page.evaluate(() => window.__directMediaProbe.statusOf('html'))
    if (USE_SNAPDOM) {
      assert.equal(htmlStatus.engine, 'snapdom')
      assert.equal(htmlStatus.presentation, 'scene')
    } else {
      assert.equal(htmlStatus.supported, false)
      assert.equal(htmlStatus.reason, 'capture-unavailable')
      assert.equal(htmlStatus.presentation, 'page')
    }
  })

  const imgBox = await page.evaluate(() => window.__directMediaProbe.boxOf('slot-img'))
  for (const cfg of IMG_CASES) {
    await check(`img ${cfg.label}`, async () => {
      await page.evaluate(({ fit, pos, radius, extra }) => {
        window.__directMediaProbe.setImgInScene(false)
        window.__directMediaProbe.setImgStyle(fit, pos, radius, extra)
      }, cfg)
      await page.waitForFunction(() => window.__directMediaProbe.statusOf('img')?.presentation === 'page', { timeout: 5_000 })
      await waitForFrames(page, 2)
      const pageShot = await captureBox(page, imgBox, DPR)
      await page.evaluate(() => window.__directMediaProbe.setImgInScene(true))
      await page.waitForFunction(() => window.__directMediaProbe.statusOf('img')?.presentation === 'scene', { timeout: 5_000 })
      await waitForFrames(page, 3)
      const status = await page.evaluate(() => window.__directMediaProbe.statusOf('img'))
      assert.equal(status.supported, true)
      assert.equal(status.engine, IMG_ENGINE, `expected ${IMG_ENGINE}, got ${status.engine}`)
      const sceneShot = await captureBox(page, imgBox, DPR)
      const diff = comparePixels(pageShot, sceneShot, cfg.radius > 0 ? 2 : 0)
      if (cfg.radius > 0) {
        const inner = comparePixels(pageShot, sceneShot, cfg.radius * DPR + 2)
        assert.equal(inner.over2, 0, `interior mismatch: maxDiff=${inner.maxDiff} over2=${inner.over2}`)
        assert.ok(diff.over2 <= 128, `corner AA exceeded budget: maxDiff=${diff.maxDiff} over2=${diff.over2}`)
      } else {
        assert.ok(diff.over2 <= 2, `pixel mismatch: maxDiff=${diff.maxDiff} over2=${diff.over2}`)
      }
      console.log(`    (maxDiff=${diff.maxDiff} over2=${diff.over2})`)
    })
  }

  await check('lifted img click, parent click, cursor, and alt accessibility', async () => {
    await page.evaluate(() => {
      window.__directMediaProbe.setImgStyle('fill', '50% 50%', 0, {})
      window.__directMediaProbe.setImgInScene(true)
    })
    await page.waitForFunction(() => window.__directMediaProbe.statusOf('img')?.presentation === 'scene', { timeout: 5_000 })
    await waitForFrames(page, 3)
    await assertMediaInteractionAndAx(page, imgBox, ['img', 'img-parent'], 'A named probe photo', 'img')
  })

  await check('small-img keeps own box (not stretched)', () => checkBoxParity(page, 'slot-small', 'setSmallInScene'))
  await check('inline-img keeps own box (with baseline gap)', () => checkBoxParity(page, 'slot-inline', 'setInlineInScene'))

  const photoBox = await page.evaluate(() => window.__directMediaProbe.boxOf('slot-photo'))
  for (const mode of ['big', 'small']) {
    await check(`photo scaling (${mode})`, async () => {
      await page.evaluate((m) => {
        window.__directMediaProbe.setPhotoInScene(false)
        window.__directMediaProbe.setPhotoMode(m)
      }, mode)
      await page.waitForFunction(() => window.__directMediaProbe.statusOf('photo')?.presentation === 'page', { timeout: 5_000 })
      await waitForFrames(page, 4)
      const pageShot = await captureBox(page, photoBox, DPR)
      await page.evaluate(() => window.__directMediaProbe.setPhotoInScene(true))
      await page.waitForFunction(() => window.__directMediaProbe.statusOf('photo')?.presentation === 'scene', { timeout: 5_000 })
      await waitForFrames(page, 4)
      const status = await page.evaluate(() => window.__directMediaProbe.statusOf('photo'))
      assert.equal(status.engine, IMG_ENGINE)
      const diff = comparePixels(pageShot, await captureBox(page, photoBox, DPR))
      console.log(`    (maxDiff=${diff.maxDiff} over2=${diff.over2} mean=${diff.mean})`)
      assert.ok(diff.maxDiff <= 2, `photo (${mode}) mismatch: maxDiff=${diff.maxDiff} over2=${diff.over2} mean=${diff.mean}`)
    })
  }

  for (const [label, extra] of REFUSED_STYLES) {
    await check(`refuses style: ${label}`, async () => {
      await page.evaluate(() => window.__directMediaProbe.setStyleTest(false, {}))
      await page.waitForFunction(() => window.__directMediaProbe.statusOf('style')?.presentation === 'page', { timeout: 5_000 })
      await page.evaluate((s) => window.__directMediaProbe.setStyleTest(true, s), extra)
      await waitForFrames(page, 4)
      await page.waitForFunction((useSnapdom) => {
        const s = window.__directMediaProbe.statusOf('style')
        if (!s) return false
        return useSnapdom ? s.engine === 'snapdom' && s.presentation === 'scene' : s.supported === false && s.reason === 'capture-unavailable'
      }, { timeout: 3_000 }, USE_SNAPDOM)
    })
  }

  const swapBox = await page.evaluate(() => window.__directMediaProbe.boxOf('slot-swap'))
  await check('live img swap updates pixels in scene', async () => {
    await page.evaluate(() => window.__directMediaProbe.setSwapMode('red'))
    await page.waitForFunction((eng) => window.__directMediaProbe.statusOf('swap')?.engine === eng, { timeout: 5_000 }, IMG_ENGINE)
    await waitForFrames(page, 3)
    const redRgb = pixelAt(await captureBox(page, swapBox, DPR), 60 * DPR, 40 * DPR)
    assert.ok(redRgb[0] > 180 && redRgb[2] < 90, `expected red, got ${redRgb}`)
    await page.evaluate(() => window.__directMediaProbe.setSwapMode('blue'))
    await waitForFrames(page, 5)
    const blueRgb = pixelAt(await captureBox(page, swapBox, DPR), 60 * DPR, 40 * DPR)
    assert.ok(blueRgb[2] > 160 && blueRgb[0] < 60, `expected blue after key swap, got ${blueRgb}`)
  })
  if (!USE_SNAPDOM) {
    await check('adding caption leaves direct-media', async () => {
      await page.evaluate(() => window.__directMediaProbe.setSwapMode('caption'))
      await waitForSwapExit(page)
    })
    await check('dynamically adding box-shadow leaves direct-media', async () => {
      await page.evaluate(() => window.__directMediaProbe.setSwapMode('red'))
      await page.waitForFunction(() => window.__directMediaProbe.statusOf('swap')?.engine === 'direct-media' && window.__directMediaProbe.statusOf('swap')?.presentation === 'scene', { timeout: 5_000 })
      await waitForFrames(page, 3)
      await page.evaluate(() => window.__directMediaProbe.setSwapMode('shadow'))
      await waitForSwapExit(page)
    })
  }

  const dynBox = await page.evaluate(() => window.__directMediaProbe.boxOf('slot-dyn'))
  await check('style-only inline object-fit + border-radius updates in scene', async () => {
    await page.evaluate(() => { window.__directMediaProbe.setAncestorClass(false); window.__directMediaProbe.setDynamicStyle('fill', 0) })
    await page.waitForFunction((eng) => window.__directMediaProbe.statusOf('dyn')?.engine === eng, { timeout: 5_000 }, IMG_ENGINE)
    await waitForFrames(page, 3)
    const before = pixelAt(await captureBox(page, dynBox, DPR), 2 * DPR, 2 * DPR)
    await page.evaluate(() => window.__directMediaProbe.setDynamicStyle('contain', 24))
    await waitForFrames(page, 5)
    const after = pixelAt(await captureBox(page, dynBox, DPR), 2 * DPR, 2 * DPR)
    assert.ok(before[0] > 180, `expected red top-left in fill mode, got ${before}`)
    assert.ok(after[0] < 90, `expected dark top-left after contain+radius change, got ${after}`)
  })
  if (!USE_SNAPDOM) {
    await check('style-only ancestor class change updates in scene', async () => {
      await page.evaluate(() => { window.__directMediaProbe.setAncestorClass(false); window.__directMediaProbe.setDynamicStyle('fill', 0) })
      await waitForFrames(page, 5)
      const before = pixelAt(await captureBox(page, dynBox, DPR), 2 * DPR, 2 * DPR)
      await page.evaluate(() => window.__directMediaProbe.setAncestorClass(true))
      await waitForFrames(page, 5)
      const after = pixelAt(await captureBox(page, dynBox, DPR), 2 * DPR, 2 * DPR)
      assert.ok(before[0] > 180 && after[0] < 90, `ancestor class failed: ${before} -> ${after}`)
    })
    const themeBox = await page.evaluate(() => window.__directMediaProbe.boxOf('slot-theme'))
    await check('ancestor data-theme attribute change updates in scene', async () => {
      await page.evaluate(() => { delete document.documentElement.dataset.theme })
      await waitForFrames(page, 5)
      const before = pixelAt(await captureBox(page, themeBox, DPR), 2 * DPR, 2 * DPR)
      await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
      await waitForFrames(page, 6)
      const after = pixelAt(await captureBox(page, themeBox, DPR), 2 * DPR, 2 * DPR)
      await page.evaluate(() => { delete document.documentElement.dataset.theme })
      assert.ok(before[0] > 180 && after[0] < 90, `data-theme=dark failed: ${before} -> ${after}`)
    })
  }

  await check('WebGL2 canvas without preserveDrawingBuffer is refused', async () => {
    const webglBox = await page.evaluate(() => window.__directMediaProbe.boxOf('slot-webgl'))
    await waitForFrames(page, 3)
    const status = await page.evaluate(() => window.__directMediaProbe.statusOf('webgl'))
    const rgb = centerRgb(await captureBox(page, webglBox, DPR))
    if (USE_SNAPDOM) {
      assert.notEqual(status.engine, 'direct-media')
      console.log(`    (snapdom path: engine=${status.engine} presentation=${status.presentation} rgb=${rgb})`)
    } else {
      assert.equal(status.supported, false)
      assert.equal(status.reason, 'capture-unavailable')
      assert.equal(status.presentation, 'page')
      assert.ok(rgb[0] > 200 && rgb[2] > 200 && rgb[1] < 60, `expected magenta WebGL pixels, got ${rgb}`)
    }
  })

  await check('video live RGB, click/parent/cursor, aria-label, pause idle-zero, and round-trip', async () => {
    const videoBox = await page.evaluate(() => window.__directMediaProbe.boxOf('slot-video'))
    const videoStatus = await page.evaluate(() => window.__directMediaProbe.statusOf('video'))
    assert.equal(videoStatus.engine, 'direct-media')
    assert.equal(videoStatus.presentation, 'scene')
    await assertMediaInteractionAndAx(page, videoBox, ['video', 'video-parent'], 'Live probe video', 'video')
    const waitForRgb = async (label, pred) => {
      const deadline = Date.now() + 4_000
      while (Date.now() < deadline) {
        await waitForFrames(page, 2)
        const rgb = centerRgb(await captureBox(page, videoBox, DPR))
        if (pred(rgb)) return rgb
      }
      throw new Error(`Timed out waiting for video phase ${label}; last rgb=${JSON.stringify(centerRgb(await captureBox(page, videoBox, DPR)))}`)
    }
    const vidRed = await waitForRgb('red', ([r, g]) => r > 180 && g < 90)
    await page.evaluate(() => window.__directMediaProbe.setVideoColor('#2f9e44'))
    const vidGreen = await waitForRgb('green', ([r, g]) => g > 130 && r < 90)
    await page.evaluate(() => window.__directMediaProbe.setVideoColor('#1971c2'))
    const vidBlue = await waitForRgb('blue', ([r, , b]) => b > 160 && r < 60)
    await page.evaluate(() => window.__directMediaProbe.pauseVideo())
    await waitForFrames(page, 4)
    const drawsBefore = await page.evaluate(() => window.__directMediaProbe.hostStats()?.renderCount ?? 0)
    assert.ok(drawsBefore > 0, `Expected renders > 0 before idle-zero check, got ${drawsBefore}`)
    await waitForFrames(page, 12)
    const drawsAfter = await page.evaluate(() => window.__directMediaProbe.hostStats()?.renderCount ?? 0)
    assert.equal(drawsAfter, drawsBefore, `Paused <video> kept rendering: ${drawsBefore} -> ${drawsAfter}`)
    await page.evaluate(() => window.__directMediaProbe.setVideoInScene(false))
    await page.waitForFunction(() => window.__directMediaProbe.statusOf('video')?.presentation === 'page', { timeout: 5_000 })
    await page.evaluate(() => window.__directMediaProbe.setVideoInScene(true))
    await page.waitForFunction(() => window.__directMediaProbe.statusOf('video')?.presentation === 'scene', { timeout: 5_000 })
    console.log(`    (${vidRed} -> ${vidGreen} -> ${vidBlue}, paused ${drawsBefore} -> ${drawsAfter})`)
  })

  await check('cross-origin tainted img refused cleanly', async () => {
    await page.evaluate((u) => window.__directMediaProbe.setCorsUrl(u), corsUrl)
    await page.waitForFunction(() => {
      const s = window.__directMediaProbe.statusOf('cors')
      return s !== null && (s.supported === false || s.engine === 'snapdom')
    }, { timeout: 5_000 })
    const corsStatus = await page.evaluate(() => window.__directMediaProbe.statusOf('cors'))
    if (USE_SNAPDOM) {
      assert.notEqual(corsStatus.engine, 'direct-media')
    } else {
      assert.equal(corsStatus.presentation, 'page')
      assert.equal(corsStatus.reason, 'unsupported-content')
    }
  })

  await check('cross-origin ACAO:* img without crossorigin attribute causes zero errors', async () => {
    await page.evaluate((u) => window.__directMediaProbe.setCorsAcaoUrl(u), corsAcaoUrl)
    await waitForFrames(page, 10)
    const status = await page.evaluate(() => window.__directMediaProbe.statusOf('corsAcao'))
    if (USE_SNAPDOM) {
      assert.equal(status?.engine, 'snapdom')
      assert.equal(status?.presentation, 'scene')
    } else {
      assert.equal(status?.presentation, 'page')
      assert.equal(status?.reason, 'unsupported-content')
    }
    assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join('; ')}`)
  })

  assert.deepEqual(errors, [], `Page errors: ${errors.join('; ')}`)
  if (failures.length > 0) {
    console.error(`\nFAIL: probe:gpu-direct-media (${failures.length} failures)`)
    process.exitCode = 1
  } else {
    console.log('\nPASS: probe:gpu-direct-media')
  }
} finally {
  await browser.close()
  await vite.close()
  corsServer.close()
}
