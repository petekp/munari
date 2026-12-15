// Live Chrome checks for built clean-room consumer Vite bundles (`dist/`).
//
// Serves static production bundles over HTTP and exercises enhanced WebGPU +
// HTML-in-canvas, degraded native fallback, and non-Chromium snapDOM capture,
// on the `/gpu` binding (S1, S5) and on the root Three.js binding with React
// Three Fiber (S4). Until 2026-12-15 S4 was built and server-rendered but
// never opened, so a packed root renderer that failed to start passed.
//
// Ownership: `instruments/consumer-smoke/` browser runtime checks.

import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { assertCanvasSettles } from '../gpuSettle.mjs'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
}

const chromePath = findChrome()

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
  const b64 = await page.screenshot({ encoding: 'base64', clip: rect, captureBeyondViewport: false })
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
  const browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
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
    // Before any lift the page's Surfaces claim no frames, so the demand canvas settles and then draws nothing.
    await assertCanvasSettles(page, () => page.evaluate(() => window.__consumerProbe.getStats()), "The idle consumer page's main canvas", { budgetMs: 2500, idleMs: 500 })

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
  const browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [
      '--disable-features=CanvasDrawElement,WebGPUService',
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
  const browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--disable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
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
  const browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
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

// The S4 card's lacquer body, #8c1022, lit: red well above green and blue.
function countLacquerPixels(page, rect) {
  return page.screenshot({ encoding: 'base64', clip: rect, captureBeyondViewport: false }).then((b64) => page.evaluate(async (imgB64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${imgB64}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    let lacquer = 0
    for (let i = 0; i < d.length; i += 4) if (d[i] > 90 && d[i] > d[i + 1] + 50 && d[i] > d[i + 2] + 40) lacquer += 1
    return { lacquer, total: c.width * c.height }
  }, b64))
}

// S4 lifts its button into the root Three.js scene with a real click, checks
// the scene draws the card, clicks it back through the scene, checks the live
// button is the same element, and lifts it again with a click at its page place.
async function runS4Three(s4Dist) {
  assert.ok(chromePath, 'Chrome executable is required')
  const srv = await serveDist(s4Dist)
  const browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--ignore-gpu-blocklist'],
  })
  try {
    const { page, errors } = await openPage(browser, srv.url)
    // The root binding keeps a structural copy of the content, marked
    // data-munari-snapshot: in its capture root while the card is on the page,
    // and hidden on the page while the card is in the scene (decisions.md #63).
    // The live button is the one match outside a copy.
    const liveButtons = () => [...document.querySelectorAll('[data-testid="toggle-three"]')].filter((match) => match.closest('[data-munari-snapshot]') === null)
    await page.waitForSelector('[data-testid="toggle-three"]', { timeout: 10_000 })
    const button = await (await page.evaluateHandle(liveButtons)).evaluateHandle((matches) => matches[0] ?? null)
    assert.ok(await button.evaluate((el) => el !== null), 'S4: the page has no live toggle button outside the copies')
    const supported = await page.$eval('[data-testid="supported"]', (el) => el.textContent)
    if (process.env.STRICT_CAPABILITY === '1') assert.equal(supported, 'yes', 'STRICT_CAPABILITY=1 requires HTML-in-canvas capability')
    if (supported !== 'yes') {
      assert.ok(!process.env.CONSUMER_SMOKE_FAULT, `S4: CONSUMER_SMOKE_FAULT=${process.env.CONSUMER_SMOKE_FAULT} needs HTML-in-canvas capability, which this Chrome lacks`)
      return { supported: false }
    }
    const box = await button.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { x: r.left, y: r.top, width: r.width, height: r.height }
    })
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    const pagePixels = await countLacquerPixels(page, box)
    assert.ok(pagePixels.lacquer < pagePixels.total * 0.01, `S4: the page already shows the lacquer before the lift: ${JSON.stringify(pagePixels)}`)
    const presentation = () => page.$eval('[data-testid="presentation"]', (el) => el.textContent)
    await page.mouse.click(center.x, center.y)
    await page.waitForFunction(() => document.querySelector('[data-testid="presentation"]').textContent === 'scene', { timeout: 15_000 }).catch(async () => {
      throw new Error(`S4: the button did not present in the scene (presentation ${await presentation()}); errors: ${errors.join('; ')}`)
    })
    await new Promise((r) => setTimeout(r, 450))
    const scenePixels = await countLacquerPixels(page, box)
    assert.ok(scenePixels.lacquer > scenePixels.total * 0.25, `S4: the scene drew too little of the lacquer card: ${JSON.stringify(scenePixels)}`)
    await page.mouse.click(center.x, center.y)
    await page.waitForFunction(() => document.querySelector('[data-testid="presentation"]').textContent === 'page', { timeout: 15_000 }).catch(async () => {
      throw new Error(`S4: a click through the scene did not return the button to the page (presentation ${await presentation()})`)
    })
    const live = await page.evaluate((el, matches) => ({ connected: el.isConnected, count: matches.length, same: matches[0] === el }), button, await page.evaluateHandle(liveButtons))
    assert.deepEqual(live, { connected: true, count: 1, same: true }, 'S4: the live button must be the same, single element through the round trip')
    await page.mouse.click(center.x, center.y)
    await page.waitForFunction(() => document.querySelector('[data-testid="presentation"]').textContent === 'scene', { timeout: 15_000 }).catch(async () => {
      throw new Error(`S4: a click at the landed button's page place did not reach it (presentation ${await presentation()})`)
    })
    assert.equal(errors.length, 0, `Browser errors in S4 Three: ${errors.join('; ')}`)
    return { supported: true, scenePixels }
  } finally {
    await browser.close()
    await srv.close()
  }
}

export async function runBrowserChecks({ s1Dist, s4Dist, s5Dist }, stage) {
  const s1Enhanced = await stage('S1 enhanced', () => runS1Enhanced(s1Dist))
  const s1Hydration = await stage('S1 hydration', () => runS1Hydration(s1Dist))
  const s1Degraded = await stage('S1 degraded', () => runS1Degraded(s1Dist))
  const s4Start = performance.now()
  const s4Three = { ...(await stage('S4 browser', () => runS4Three(s4Dist))), ms: Math.round(performance.now() - s4Start) }
  const s5Snapdom = await stage('S5 browser', () => runS5Snapdom(s5Dist))
  return { s1Enhanced, s1Hydration, s1Degraded, s4Three, s5Snapdom }
}
