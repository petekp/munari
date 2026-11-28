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
