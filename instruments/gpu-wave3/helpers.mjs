// Shared browser harness helpers for `gate:gpu-wave3`.

import assert from 'node:assert/strict'

export const DPR = 2
const THREE_URL_RE = /(?:^|\/)(?:three(?:[./_-]|$)|three-mesh-bvh|@react-three)/i
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function openWave3Page(browser, url) {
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

export async function assertZeroIdle(page, label, canvasId) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(
    (id) => {
      const s = window.__munari?.gpuStats?.(id)
      return s && s.renderCount > 0 && s.workClaims === 0
    },
    { timeout: 30_000 },
    canvasId,
  )
  // Wait for post-interaction SwiftShader paints / springs to settle before the strict 450ms idle-zero window.
  const deadline = Date.now() + 6000
  let settled = false
  let last0 = 0
  let last1 = 0
  while (Date.now() < deadline) {
    const r0 = await page.evaluate((id) => window.__munari.gpuStats(id), canvasId)
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    await sleep(200)
    const r1 = await page.evaluate((id) => window.__munari.gpuStats(id), canvasId)
    last0 = r0?.renderCount ?? 0
    last1 = r1?.renderCount ?? 0
    if (r0 && r1 && r1.renderCount === r0.renderCount && r1.workClaims === 0) {
      settled = true
      break
    }
  }
  assert.ok(settled, `${label} did not settle within 6000ms (renders ${last0} -> ${last1})`)
  const s0 = await page.evaluate((id) => window.__munari.gpuStats(id), canvasId)
  await sleep(450)
  const s1 = await page.evaluate((id) => window.__munari.gpuStats(id), canvasId)
  assert.equal(s1.renderCount, s0.renderCount, `${label} rendered while idle: ${s0.renderCount} -> ${s1.renderCount}`)
  return s1.renderCount - s0.renderCount
}

export async function clickSlotTarget(page, slotIndex, cardSelector, targetSelector) {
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

export async function sampleSlotTargetInsetRgb(page, slotIndex, cardSelector, targetSelector) {
  const box = await page.evaluate(
    (idx, cardSel, sel) => {
      const slot = document.querySelectorAll('[data-gpu-page-slot]')[idx]
      const target = document.querySelector(sel)
      const card = target?.closest(cardSel)
      if (!slot || !card || !target) return null
      const sr = slot.getBoundingClientRect()
      const cr = card.getBoundingClientRect()
      const er = target.getBoundingClientRect()
      return {
        x: sr.left + (er.left - cr.left),
        y: sr.top + (er.top - cr.top),
        width: er.width,
        height: er.height,
      }
    },
    slotIndex,
    cardSelector,
    targetSelector,
  )
  assert.ok(box && box.width > 12 && box.height > 8, `Missing box for ${targetSelector} in slot ${slotIndex}`)
  const png = await page.screenshot({
    clip: { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width), height: Math.ceil(box.height) },
    captureBeyondViewport: false,
  })
  const base64 = Buffer.from(png).toString('base64')
  return page.evaluate(async (b64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const y = Math.floor(height * 0.5)
    const xs = [Math.max(2, Math.floor(width * 0.09)), Math.min(width - 3, Math.floor(width * 0.91))]
    let r = 0
    let g = 0
    let b = 0
    for (const x of xs) {
      const i = (y * width + x) * 4
      r += data[i]
      g += data[i + 1]
      b += data[i + 2]
    }
    return { r: Math.round(r / xs.length), g: Math.round(g / xs.length), b: Math.round(b / xs.length) }
  }, base64)
}
