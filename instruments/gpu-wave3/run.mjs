// Wave 3A browser acceptance gate (DPR 2) for `@petepetrash/munari/gpu`:
// verifies zero Three.js / R3F modules load on `?scene=material-finishes`,
// `?scene=material-finishes&compare=glass`, and `?scene=candidates&candidate=copy`,
// plus interactive DOM preservation, glass presentation, copy flight settle, and idle-zero.

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')

const chromePath = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
].filter(Boolean).find(existsSync)

assert.ok(chromePath, 'Chrome executable is required (set CHROME_PATH)')

const DPR = 2
const THREE_URL_RE = /(?:^|\/)(?:three(?:[./_-]|$)|three-mesh-bvh|@react-three)/i
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function openWave3Page(browser, url) {
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: DPR })
  await page.setRequestInterception(true)
  const threeUrls = []
  const errors = []
  page.on('request', (req) => {
    const reqUrl = req.url()
    if (THREE_URL_RE.test(reqUrl)) threeUrls.push(reqUrl)
    if (reqUrl.endsWith('/favicon.ico')) void req.respond({ status: 204, body: '' })
    else void req.continue()
  })
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`)
  })
  await page.goto(url, { waitUntil: 'load' })
  return { page, threeUrls, errors }
}

async function assertZeroIdle(page, label, canvasId) {
  await page.waitForFunction(
    (id) => {
      const s = window.__munari?.gpuStats?.(id)
      return s && s.renderCount > 0 && s.workClaims === 0
    },
    { timeout: 10_000 },
    canvasId,
  )
  await sleep(120)
  const s0 = await page.evaluate((id) => window.__munari.gpuStats(id), canvasId)
  await sleep(450)
  const s1 = await page.evaluate((id) => window.__munari.gpuStats(id), canvasId)
  assert.equal(s1.renderCount, s0.renderCount, `${label} rendered while idle: ${s0.renderCount} -> ${s1.renderCount}`)
  return s1.renderCount - s0.renderCount
}

async function clickSlotTarget(page, slotIndex, cardSelector, targetSelector) {
  const pt = await page.evaluate(
    (idx, cardSel, sel) => {
      const slot = document.querySelectorAll('[data-gpu-page-slot]')[idx]
      const target = document.querySelector(sel)
      const card = target?.closest(cardSel)
      if (!slot || !card || !target) return null
      const sr = slot.getBoundingClientRect()
      const cr = card.getBoundingClientRect()
      const er = target.getBoundingClientRect()
      return {
        x: sr.left + (er.left - cr.left) + er.width / 2,
        y: sr.top + (er.top - cr.top) + er.height / 2,
      }
    },
    slotIndex,
    cardSelector,
    targetSelector,
  )
  assert.ok(pt, `Missing target ${targetSelector} in slot ${slotIndex}`)
  await page.mouse.click(pt.x, pt.y)
}

async function checkMaterialFinishes(browser, baseUrl) {
  const { page, threeUrls, errors } = await openWave3Page(browser, `${baseUrl}/?scene=material-finishes&bare=1`)
  try {
    await page.waitForFunction(
      () => {
        const slots = [...document.querySelectorAll('[data-gpu-page-slot]')]
        const s = window.__munari?.gpuStats?.('material-finishes')
        return slots.length >= 3 && s && s.renderCount > 0 && slots.every((el) => getComputedStyle(el).visibility === 'hidden')
      },
      { timeout: 20_000 },
    )
    const idleInitial = await assertZeroIdle(page, 'MaterialFinishes initial', 'material-finishes')

    await clickSlotTarget(page, 0, '.mf-card', '.mf-product .mf-button--solid')
    await sleep(100)
    const bagText = await page.$eval('.mf-product .mf-button--solid', (el) => el.textContent)
    assert.equal(bagText, 'In bag: 1', `Expected product bag increment, got ${bagText}`)

    await clickSlotTarget(page, 1, '.mf-card', '#mf-session-name')
    await page.keyboard.type(' (gpu)')
    await clickSlotTarget(page, 1, '.mf-card', '.mf-form .mf-button')
    await sleep(100)
    const savedText = await page.$eval('[data-testid="mf-saved"]', (el) => el.textContent)
    assert.ok(savedText?.includes('(gpu)'), `Expected saved session text with (gpu), got ${savedText}`)

    const idleAfter = await assertZeroIdle(page, 'MaterialFinishes after click', 'material-finishes')
    assert.deepEqual(threeUrls, [], `material-finishes unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `material-finishes wave3 errors: ${errors.join('; ')}`)
    return { cardsInScene: true, bagText, savedText, idleInitial, idleAfter, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkMaterialFinishesGlass(browser, baseUrl) {
  const { page, threeUrls, errors } = await openWave3Page(browser, `${baseUrl}/?scene=material-finishes&compare=glass&bare=1`)
  try {
    await page.waitForFunction(
      () => {
        const slots = [...document.querySelectorAll('[data-gpu-page-slot]')]
        const s = window.__munari?.gpuStats?.('material-finishes-glass')
        return slots.length >= 9 && s && s.renderCount > 0 && slots.every((el) => getComputedStyle(el).visibility === 'hidden')
      },
      { timeout: 20_000 },
    )
    const idleInitial = await assertZeroIdle(page, 'MaterialFinishesGlass initial', 'material-finishes-glass')

    await clickSlotTarget(page, 1, '.mfg-card', '[data-glass-card="0"] .mfg-button')
    await sleep(100)
    const btnText = await page.$eval('[data-glass-card="0"] .mfg-button', (el) => el.textContent)
    assert.equal(btnText, 'Saved 1', `Expected glass card save click -> Saved 1, got ${btnText}`)

    assert.deepEqual(threeUrls, [], `material-finishes compare=glass unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `material-finishes compare=glass errors: ${errors.join('; ')}`)
    return { glassCards: 8, btnText, idleInitial, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkCandidateCopy(browser, baseUrl) {
  const { page, threeUrls, errors } = await openWave3Page(browser, `${baseUrl}/?scene=candidates&candidate=copy&bare=1`)
  try {
    await page.waitForSelector('.cand-code-bar .cand-btn', { timeout: 10_000 })
    await sleep(150)

    await page.click('.cand-code-bar .cand-btn')
    await page.waitForFunction(
      () => {
        const gone = document.querySelector('.cand-code-holder')?.hasAttribute('data-gone')
        const s = window.__munari?.gpuStats?.('candidate-copy')
        return Boolean(gone && s && s.renderCount > 0)
      },
      { timeout: 5_000 },
    )
    await page.waitForFunction(
      () => !document.querySelector('.cand-code-holder')?.hasAttribute('data-gone'),
      { timeout: 5_000 },
    )
    const hintText = await page.$eval('.cand-hint', (el) => el.textContent)
    assert.ok(hintText?.includes('Copied 1 time'), `Expected Copied 1 time, got ${hintText}`)

    const idleAfter = await assertZeroIdle(page, 'CandidateCopy settled', 'candidate-copy')
    assert.deepEqual(threeUrls, [], `candidates&candidate=copy unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `candidates&candidate=copy errors: ${errors.join('; ')}`)
    return { copied: 1, idleAfter, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkSelection(browser, baseUrl) {
  const { page, threeUrls, errors } = await openWave3Page(browser, `${baseUrl}/?scene=selection&bare=1`)
  try {
    await page.waitForSelector('.sel-prose p', { timeout: 10_000 })
    await sleep(200)
    const fromPt = await page.evaluate(() => {
      const r = document.querySelector('.sel-prose p').getBoundingClientRect()
      return { x: Math.round(r.left + 8), y: Math.round(r.top + 14) }
    })
    await page.mouse.move(fromPt.x, fromPt.y)
    await page.mouse.down()
    await page.mouse.move(fromPt.x + 260, fromPt.y + 36, { steps: 6 })
    await page.mouse.up()
    await page.waitForFunction(
      () => {
        const len = (window.getSelection()?.toString() ?? '').trim().length
        const s = window.__munari?.gpuStats?.('selection')
        return len > 5 && s && s.renderCount > 1
      },
      { timeout: 10_000 },
    )
    const selectedLen = await page.evaluate(() => (window.getSelection()?.toString() ?? '').trim().length)
    const idleSelected = await assertZeroIdle(page, 'Selection active', 'selection')

    // Clear selection and confirm fade-out returns to 0 idle renders.
    await page.evaluate(() => window.getSelection()?.removeAllRanges())
    const idleCleared = await assertZeroIdle(page, 'Selection cleared', 'selection')
    assert.deepEqual(threeUrls, [], `selection unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `selection wave3 errors: ${errors.join('; ')}`)
    return { selectedLen, idleSelected, idleCleared, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkVeil(browser, baseUrl) {
  const { page, threeUrls, errors } = await openWave3Page(browser, `${baseUrl}/?scene=veil&bare=1`)
  try {
    await page.waitForSelector('.veil-slab', { timeout: 10_000 })
    const initialIdle = await assertZeroIdle(page, 'Veil initial', 'veil')

    await page.evaluate(() => {
      const scroller = document.querySelector('.veil-page')
      if (scroller) scroller.scrollTop = 240
    })
    await sleep(300)
    const slabTransform = await page.$eval('.veil-slab', (el) => el.style.transform)
    assert.ok(slabTransform.includes('translate3d'), `Expected slab transform after scroll, got ${slabTransform}`)
    const scrolledIdle = await assertZeroIdle(page, 'Veil after scroll', 'veil')

    assert.deepEqual(threeUrls, [], `veil unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `veil wave3 errors: ${errors.join('; ')}`)
    return { slabTransform, initialIdle, scrolledIdle, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkFlight(browser, baseUrl) {
  const { page, threeUrls, errors } = await openWave3Page(browser, `${baseUrl}/?scene=flight&bare=1`)
  try {
    await page.waitForSelector('.l14-card[data-card="c1"]', { timeout: 10_000 })
    await sleep(250)
    const rest0 = await page.evaluate(() => window.__munari?.gpuStats?.('flight')?.renderCount ?? 0)
    await sleep(300)
    const rest1 = await page.evaluate(() => window.__munari?.gpuStats?.('flight')?.renderCount ?? 0)
    assert.equal(rest1, rest0, `Flight rendered while resting: ${rest0} -> ${rest1}`)

    const { from, to } = await page.evaluate(() => {
      const card = document.querySelector('.l14-card[data-card="c1"]')?.getBoundingClientRect()
      const todayCol = document.querySelector('.l14-col[data-col="today"]')?.getBoundingClientRect()
      if (!card || !todayCol) return { from: null, to: null }
      return {
        from: { x: Math.round(card.left + card.width * 0.4), y: Math.round(card.top + 30) },
        to: { x: Math.round(todayCol.left + todayCol.width * 0.5), y: Math.round(todayCol.top + 120) },
      }
    })
    assert.ok(from && to, 'Expected queue card c1 and today column')

    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.waitForFunction(() => Boolean(window.__flight?.flight.current), { timeout: 5_000 })
    await page.mouse.move(to.x, to.y, { steps: 10 })
    await page.waitForFunction(
      () => {
        const f = window.__flight?.flight.current
        const s = window.__munari?.gpuStats?.('flight')
        return Boolean(f && f.plate.p.z > 20 && s && s.renderCount > 0)
      },
      { timeout: 10_000 },
    )
    await page.mouse.up()
    await page.waitForFunction(() => !window.__flight, { timeout: 10_000 })

    const movedToToday = await page.evaluate(() =>
      Boolean(document.querySelector('.l14-col[data-col="today"] .l14-card[data-card="c1"]')),
    )
    assert.equal(movedToToday, true, 'Expected dragged card c1 to land in Today column')
    const idleAfterDrop = await assertZeroIdle(page, 'Flight settled', 'flight')

    await page.click('.l14-card[data-card="c9"] .l14-del')
    await page.waitForFunction(() => !window.__flight && document.querySelectorAll('.l14-slot').length === 8, {
      timeout: 10_000,
    })

    assert.deepEqual(threeUrls, [], `flight unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `flight wave3 errors: ${errors.join('; ')}`)
    return { movedToToday, remainingSlots: 8, idleAfterDrop, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkFrontierBounce(browser, baseUrl) {
  const { page, threeUrls, errors } = await openWave3Page(
    browser,
    `${baseUrl}/?scene=frontier-prototype&variant=bounce&bare=1`,
  )
  try {
    await page.waitForFunction(
      () => {
        const slots = [...document.querySelectorAll('[data-gpu-page-slot]')]
        const s = window.__munari?.gpuStats?.('frontier-bounce')
        return slots.length >= 3 && s && s.renderCount > 0 && slots.every((el) => getComputedStyle(el).visibility === 'hidden')
      },
      { timeout: 20_000 },
    )
    const idleInitial = await assertZeroIdle(page, 'FrontierBounce initial', 'frontier-bounce')

    await clickSlotTarget(page, 1, '.fb-top-root', '.fb-cap-pill:nth-child(2)')
    await page.waitForFunction(
      () => document.querySelectorAll('.fb-cap-pill')[1]?.getAttribute('aria-pressed') === 'true',
      { timeout: 10_000 },
    )
    const idleAfterFinish = await assertZeroIdle(page, 'FrontierBounce finish toggle', 'frontier-bounce')

    assert.deepEqual(threeUrls, [], `frontier-bounce unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `frontier-bounce wave3 errors: ${errors.join('; ')}`)
    return { panesInScene: 3, idleInitial, idleAfterFinish, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

async function checkDistortionWave(browser, baseUrl) {
  const { page, threeUrls, errors } = await openWave3Page(browser, `${baseUrl}/?scene=distortion-wave&bare=1`)
  try {
    await page.waitForFunction(
      () => {
        const s = window.__munari?.gpuStats?.('distortion-wave')
        return Boolean(s && s.renderCount > 0)
      },
      { timeout: 20_000 },
    )
    const idleInitial = await assertZeroIdle(page, 'DistortionWave initial', 'distortion-wave')
    const initialRenders = await page.evaluate(() => window.__munari.gpuStats('distortion-wave').renderCount)

    await page.click('[aria-label="Papaya"]')
    await page.waitForFunction(
      () => document.querySelector('.wave-color-name')?.textContent === 'Papaya',
      { timeout: 5000 },
    )
    await page.waitForFunction(
      (prev) => {
        const s = window.__munari?.gpuStats?.('distortion-wave')
        return Boolean(s && s.renderCount > prev && s.workClaims === 0)
      },
      { timeout: 10_000 },
      initialRenders,
    )
    const idleAfterSwatch = await assertZeroIdle(page, 'DistortionWave after swatch', 'distortion-wave')

    await page.click('.wave-theme')
    await page.waitForFunction(
      () => document.querySelector('.wave-page')?.getAttribute('data-theme') === 'light',
      { timeout: 5000 },
    )
    await page.waitForFunction(
      () => {
        const s = window.__munari?.gpuStats?.('distortion-wave')
        return Boolean(s && s.workClaims === 0)
      },
      { timeout: 10_000 },
    )
    const idleAfterTheme = await assertZeroIdle(page, 'DistortionWave after theme', 'distortion-wave')
    const finalRenders = await page.evaluate(() => window.__munari.gpuStats('distortion-wave').renderCount)

    assert.deepEqual(threeUrls, [], `distortion-wave unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `distortion-wave wave3 errors: ${errors.join('; ')}`)
    return {
      swatchName: 'Papaya',
      theme: 'light',
      waveFrames: finalRenders - initialRenders,
      idleInitial,
      idleAfterSwatch,
      idleAfterTheme,
      zeroThreeModules: true,
    }
  } finally {
    await page.close()
  }
}

let server
let browser
const deadline = setTimeout(() => {
  console.error('gpu-wave3 gate: hard 120s deadline hit')
  browser?.process()?.kill('SIGKILL')
  process.exit(1)
}, 120_000)

try {
  server = await createServer({
    root: labRoot,
    configFile: path.join(labRoot, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
    logLevel: 'silent',
  })
  await server.listen()
  const baseUrl = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      ...(process.platform === 'linux' || process.env.CI ? ['--no-sandbox'] : []),
    ],
  })

  const materialFinishes = await checkMaterialFinishes(browser, baseUrl)
  const materialFinishesGlass = await checkMaterialFinishesGlass(browser, baseUrl)
  const candidateCopy = await checkCandidateCopy(browser, baseUrl)
  const selection = await checkSelection(browser, baseUrl)
  const veil = await checkVeil(browser, baseUrl)
  const flight = await checkFlight(browser, baseUrl)
  const frontierBounce = await checkFrontierBounce(browser, baseUrl)
  const distortionWave = await checkDistortionWave(browser, baseUrl)
  console.log(
    JSON.stringify(
      { gate: 'gpu-wave3', dpr: DPR, materialFinishes, materialFinishesGlass, candidateCopy, selection, veil, flight, frontierBounce, distortionWave },
      null,
      2,
    ),
  )
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}
