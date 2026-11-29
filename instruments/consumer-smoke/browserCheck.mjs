// Live Chrome checks for built clean-room consumer Vite bundles (`dist/`).
//
// Serves static production bundles over HTTP and exercises enhanced WebGPU +
// HTML-in-canvas, degraded native fallback, and non-Chromium snapDOM capture.
//
// Ownership: `instruments/consumer-smoke/` browser runtime checks.

import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
}

const chromePath = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
]
  .filter(Boolean)
  .find(existsSync)

function serveDist(distDir) {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      const reqPath = (req.url ?? '/').split('?')[0]
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '')
      const full = path.resolve(distDir, rel)
      if (!full.startsWith(distDir) || !existsSync(full)) {
        res.statusCode = 404
        res.end('Not found')
        return
      }
      const ext = path.extname(full)
      res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream')
      res.end(readFileSync(full))
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      assert.ok(addr && Number.isInteger(addr.port), 'Failed to bind static dist server')
      resolvePromise({ url: `http://127.0.0.1:${addr.port}`, close: () => new Promise((r) => server.close(r)) })
    })
  })
}

async function openPage(browser, url) {
  const page = await browser.newPage()
  await page.setViewport({ width: 1024, height: 768, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${String(e)}`))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource:')) {
      errors.push(`console.error: ${m.text()}`)
    }
  })
  await page.goto(url, { waitUntil: 'load' })
  return { page, errors }
}

async function countNonBackgroundPixels(page, rect) {
  const b64 = await page.screenshot({ encoding: 'base64', clip: rect })
  return page.evaluate(async (imgB64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${imgB64}`
    await new Promise((res, rej) => {
      img.onload = res
      img.onerror = rej
    })
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    let nonBg = 0
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - 244) > 10 || Math.abs(d[i + 1] - 241) > 10 || Math.abs(d[i + 2] - 234) > 10) {
        nonBg += 1
      }
    }
    return { nonBg, total: c.width * c.height }
  }, b64)
}

async function runS1Enhanced(s1Dist) {
  assert.ok(chromePath, 'Chrome executable is required for consumer browser smoke')
  const srv = await serveDist(s1Dist)
  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
      ...(process.env.CI ? ['--no-sandbox'] : []),
    ],
  })
  try {
    const { page, errors } = await openPage(browser, srv.url)
    await page.waitForFunction(() => Boolean(window.__consumerProbe), { timeout: 10_000 })
    const cap = await page.evaluate(() => window.__consumerProbe.supportsCapture())
    if (process.env.STRICT_CAPABILITY === '1') {
      assert.equal(cap, true, 'STRICT_CAPABILITY=1 requires HTML-in-canvas capability')
    }
    assert.equal(
      await page.$eval('[data-testid="hook-supported"]', (el) => el.textContent),
      cap ? 'yes' : 'no',
      'useCaptureSupport() hook must match supportsCapture()',
    )
    const idleStats = await page.evaluate(() => window.__consumerProbe.getStats())
    assert.equal(idleStats?.activeSurfaces ?? 0, 0, 'Idle consumer page must have 0 active GPU surfaces')

    const preLift = await page.evaluate(() => {
      const t = document.querySelector('[data-testid="target"]').getBoundingClientRect()
      const b = document.querySelector('[data-testid="card-btn"]').getBoundingClientRect()
      const cx = window.innerWidth / 2
      const cy = window.innerHeight / 2
      // With fov=42deg and z=48 (see fixtures.mjs), camZ = h / (2 * tan(21deg))
      const camZ = window.innerHeight / (2 * Math.tan((42 * Math.PI) / 360))
      const scale = camZ / (camZ - 48)
      const bx = b.left + b.width / 2
      const by = b.top + b.height / 2
      return {
        targetBox: { x: Math.max(0, t.left), y: Math.max(0, t.top), width: Math.max(40, t.width), height: Math.max(40, t.height) },
        liftedBtn: { x: cx + (bx - cx) * scale, y: cy + (by - cy) * scale },
      }
    })

    await page.click('[data-testid="card-input"]')
    await page.keyboard.type('hello-user')
    await page.click('[data-testid="toggle-scene"]')
    await page.waitForFunction(() => window.__consumerProbe.getPresentation() === 'scene', { timeout: 15_000 })
    await new Promise((r) => setTimeout(r, 450))

    const scenePixels = await countNonBackgroundPixels(page, preLift.targetBox)
    assert.ok(scenePixels.nonBg > 100, `Lifted GPU card rendered too few pixels: ${JSON.stringify(scenePixels)}`)

    await page.mouse.click(preLift.liftedBtn.x, preLift.liftedBtn.y)
    assert.equal(await page.$eval('[data-testid="clicks"]', (el) => el.textContent), '1', 'pointerRoute=relay click count')

    await page.click('[data-testid="toggle-route"]')
    await new Promise((r) => setTimeout(r, 120))
    await page.mouse.click(preLift.liftedBtn.x, preLift.liftedBtn.y)
    assert.equal(await page.$eval('[data-testid="clicks"]', (el) => el.textContent), '2', 'pointerRoute=auto click count')

    await page.click('[data-testid="toggle-scene"]')
    await page.waitForFunction(() => window.__consumerProbe.getPresentation() === 'page', { timeout: 15_000 })
    assert.equal(await page.$eval('[data-testid="card-input"]', (el) => el.value), 'hello-user', 'Retained input value after round trip')

    const stepRes = await page.evaluate(() => {
      const s1 = window.__consumerProbe.stepManual(16)
      const settle = window.__consumerProbe.settleManual()
      return { s1, settle, pos: window.__consumerProbe.getManualPos() }
    })
    assert.equal(stepRes.settle.settled, true, `manual canvas settle failed: ${JSON.stringify(stepRes)}`)
    assert.equal(errors.length, 0, `Browser errors in S1 enhanced: ${errors.join('; ')}`)
    return { cap, scenePixels, stepRes }
  } finally {
    await browser.close()
    await srv.close()
  }
}

async function runS1Degraded(s1Dist) {
  assert.ok(chromePath, 'Chrome executable is required')
  const srv = await serveDist(s1Dist)
  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: [
      '--disable-features=CanvasDrawElement,WebGPUService',
      ...(process.env.CI ? ['--no-sandbox'] : []),
    ],
  })
  try {
    const { page, errors } = await openPage(browser, srv.url)
    await page.waitForFunction(() => Boolean(window.__consumerProbe), { timeout: 10_000 })
    assert.equal(await page.evaluate(() => window.__consumerProbe.supportsCapture()), false)
    assert.equal(await page.$eval('[data-testid="hook-supported"]', (el) => el.textContent), 'no')
    await page.click('[data-testid="card-input"]')
    await page.keyboard.type('native-ok')
    await page.click('[data-testid="toggle-scene"]')
    await page.click('[data-testid="card-btn"]')
    assert.equal(await page.$eval('[data-testid="clicks"]', (el) => el.textContent), '1')
    assert.equal(await page.$eval('[data-testid="card-input"]', (el) => el.value), 'native-ok')
    assert.equal(errors.length, 0, `Browser errors in S1 degraded: ${errors.join('; ')}`)
    return { degradedOk: true }
  } finally {
    await browser.close()
    await srv.close()
  }
}

async function runS5Snapdom(s5Dist) {
  assert.ok(chromePath, 'Chrome executable is required')
  const srv = await serveDist(s5Dist)
  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--disable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
      ...(process.env.CI ? ['--no-sandbox'] : []),
    ],
  })
  try {
    const { page, errors } = await openPage(browser, srv.url)
    await page.waitForFunction(() => Boolean(window.__snapProbe), { timeout: 10_000 })
    assert.equal(await page.evaluate(() => window.__snapProbe.supportsCapture()), true, 'enableSnapdomCapture() must report supported')
    await page.click('[data-testid="card-input"]')
    await page.keyboard.type('snap-ok')
    await page.click('[data-testid="toggle-scene"]')
    await page.waitForFunction(() => window.__snapProbe.getPresentation() === 'scene', { timeout: 15_000 })
    const pixels = await countNonBackgroundPixels(page, { x: 40, y: 70, width: 280, height: 140 })
    assert.ok(pixels.nonBg > 100, `snapDOM lifted surface rendered too few pixels: ${JSON.stringify(pixels)}`)
    await page.click('[data-testid="toggle-scene"]')
    await page.waitForFunction(() => window.__snapProbe.getPresentation() === 'page', { timeout: 15_000 })
    assert.equal(await page.$eval('[data-testid="card-input"]', (el) => el.value), 'snap-ok')
    assert.equal(errors.length, 0, `Browser errors in S5 snapDOM: ${errors.join('; ')}`)
    return { pixels }
  } finally {
    await browser.close()
    await srv.close()
  }
}

async function runS1Hydration(s1Dist) {
  assert.ok(chromePath, 'Chrome executable is required for hydration check')
  const srv = await serveDist(s1Dist)
  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
      ...(process.env.CI ? ['--no-sandbox'] : []),
    ],
  })
  try {
    const { page, errors } = await openPage(browser, `${srv.url}/ssr.html`)
    await page.waitForFunction(() => Boolean(window.__consumerProbe), { timeout: 10_000 })
    const hydrationErrors = await page.evaluate(() => window.__hydrationErrors ?? [])
    assert.equal(hydrationErrors.length, 0, `Hydration recoverable errors: ${hydrationErrors.join('; ')}`)
    const cap = await page.evaluate(() => window.__consumerProbe.supportsCapture())
    if (process.env.STRICT_CAPABILITY === '1') {
      assert.equal(cap, true, 'STRICT_CAPABILITY=1 requires HTML-in-canvas capability on hydrated page')
    }
    const cardBtnBox = await page.evaluate(() => {
      const b = document.querySelector('[data-testid="card-btn"]').getBoundingClientRect()
      const cx = window.innerWidth / 2
      const cy = window.innerHeight / 2
      const camZ = window.innerHeight / (2 * Math.tan((42 * Math.PI) / 360))
      const scale = camZ / (camZ - 48)
      return { x: cx + (b.left + b.width / 2 - cx) * scale, y: cy + (b.top + b.height / 2 - cy) * scale }
    })
    await page.click('[data-testid="toggle-scene"]')
    await page.waitForFunction(() => window.__consumerProbe.getPresentation() === 'scene', { timeout: 15_000 })
    await page.mouse.click(cardBtnBox.x, cardBtnBox.y)
    assert.equal(await page.$eval('[data-testid="clicks"]', (el) => el.textContent), '1', 'hydrated lifted click count')
    await page.click('[data-testid="toggle-scene"]')
    await page.waitForFunction(() => window.__consumerProbe.getPresentation() === 'page', { timeout: 15_000 })
    assert.equal(errors.length, 0, `Browser errors in S1 hydration: ${errors.join('; ')}`)
    return { hydratedOk: true }
  } finally {
    await browser.close()
    await srv.close()
  }
}

export async function runBrowserChecks({ s1Dist, s5Dist }) {
  const s1Enhanced = await runS1Enhanced(s1Dist)
  const s1Hydration = await runS1Hydration(s1Dist)
  const s1Degraded = await runS1Degraded(s1Dist)
  const s5Snapdom = await runS5Snapdom(s5Dist)
  return { s1Enhanced, s1Hydration, s1Degraded, s5Snapdom }
}
