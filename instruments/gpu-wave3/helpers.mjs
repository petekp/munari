// Shared browser harness helpers for `gate:gpu-wave3`.

import assert from 'node:assert/strict'
import { openGatePage } from '../gpuGatePage.mjs'
import { assertCanvasSettles, waitForCanvasCondition, waitForCanvasFrameAfter } from '../gpuSettle.mjs'

export const DPR = 2
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Runs `run` on a new gate page at `url`, fails if the page requested Three.js
 * or raised an error, and closes the page. `scene` and `errorsLabel` name the
 * scene in those failures.
 */
export async function withThreeFreeScene(browser, url, scene, run, { errorsLabel = `${scene} wave3 errors` } = {}) {
  const { page, threeUrls, errors } = await openGatePage(browser, url, { deviceScaleFactor: DPR })
  try {
    const result = await run(page)
    assert.deepEqual(threeUrls, [], `${scene} unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `${errorsLabel}: ${errors.join('; ')}`)
    return { ...result, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}

const gpuStatsReader = (page, canvasId) => () => page.evaluate((id) => window.__munari?.gpuStats?.(id), canvasId)

/** Settles the `canvasId` canvas, after a frame drawn after `request` when one is given, then asserts it stays idle. */
export async function assertZeroIdle(page, label, canvasId, request) {
  return assertCanvasSettles(page, gpuStatsReader(page, canvasId), label, { budgetMs: 6000, idleMs: 450, request })
}

/** Waits for `condition` while the `canvasId` canvas keeps drawing (see waitForCanvasCondition). */
export function waitForGpuCanvas(page, canvasId, label, condition, options) {
  return waitForCanvasCondition(page, gpuStatsReader(page, canvasId), label, condition, options)
}

/** Runs `request`, then waits for a `canvasId` frame drawn after it, no frame pending, and `condition` (see waitForCanvasFrameAfter). */
export function waitForGpuFrameAfter(page, canvasId, label, request, condition, options) {
  return waitForCanvasFrameAfter(page, gpuStatsReader(page, canvasId), label, request, condition, options)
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
