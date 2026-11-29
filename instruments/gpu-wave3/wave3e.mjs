// Wave 3E checks (`Distortion Wave` and `Refraction`) for `gate:gpu-wave3`.

import assert from 'node:assert/strict'
import { DPR, assertZeroIdle, openWave3Page, sleep } from './helpers.mjs'

async function sampleMidWaveCornerDeltas(page, selector, expectedBg) {
  const rect = await page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width, height: r.height }
  }, selector)
  assert.ok(rect && rect.width > 60 && rect.height > 60, `Missing element ${selector}`)
  // Full-page capture avoids Puppeteer `{ clip }` CDP viewport adjustments that can cancel active waves.
  const claimsBefore = await page.evaluate(() => window.__munari?.gpuStats?.('distortion-wave')?.workClaims ?? 0)
  const png = await page.screenshot()
  const claimsAfter = await page.evaluate(() => window.__munari?.gpuStats?.('distortion-wave')?.workClaims ?? 0)
  assert.ok(
    claimsBefore > 0 && claimsAfter > 0,
    `Expected active mid-wave frame during corner check (claims ${claimsBefore} -> ${claimsAfter})`,
  )
  const base64 = Buffer.from(png).toString('base64')
  return page.evaluate(
    async ({ b64, box, dpr, insetCss, bg }) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const { data, width } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const x0 = Math.round((box.left + insetCss) * dpr)
      const x1 = Math.round((box.left + box.width - insetCss) * dpr)
      const y0 = Math.round((box.top + insetCss) * dpr)
      const y1 = Math.round((box.top + box.height - insetCss) * dpr)
      const pts = [
        ['tl', x0, y0],
        ['tr', x1, y0],
        ['bl', x0, y1],
        ['br', x1, y1],
      ]
      const corners = {}
      let maxDelta = 0
      for (const [name, x, y] of pts) {
        const i = (y * width + x) * 4
        const r = data[i]
        const g = data[i + 1]
        const b = data[i + 2]
        const delta = Math.max(Math.abs(r - bg[0]), Math.abs(g - bg[1]), Math.abs(b - bg[2]))
        if (delta > maxDelta) maxDelta = delta
        corners[name] = { rgb: [r, g, b], delta }
      }
      return { maxDelta, corners }
    },
    { b64: base64, box: rect, dpr: DPR, insetCss: 3, bg: expectedBg },
  )
}

async function sampleSubpixelBottomEdgeDeltas(page, selector, expectedBg) {
  const rect = await page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { left: r.left, width: r.width, bottom: r.bottom }
  }, selector)
  assert.ok(rect && rect.width > 60, `Missing element ${selector}`)
  const claimsBefore = await page.evaluate(() => window.__munari?.gpuStats?.('distortion-wave')?.workClaims ?? 0)
  const png = await page.screenshot()
  const claimsAfter = await page.evaluate(() => window.__munari?.gpuStats?.('distortion-wave')?.workClaims ?? 0)
  assert.ok(
    claimsBefore > 0 && claimsAfter > 0,
    `Expected active buildup frame during subpixel edge check (claims ${claimsBefore} -> ${claimsAfter})`,
  )
  const base64 = Buffer.from(png).toString('base64')
  return page.evaluate(
    async ({ b64, box, dpr, bg }) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const { data, width } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const baseRow = Math.round(box.bottom * dpr)
      const samples = []
      let maxDelta = 0
      for (const xFrac of [0.5, 0.62]) {
        const x = Math.round((box.left + box.width * xFrac) * dpr)
        for (const dy of [0, 1, 2]) {
          const y = baseRow + dy
          const i = (y * width + x) * 4
          const r = data[i]
          const g = data[i + 1]
          const b = data[i + 2]
          const delta = Math.max(Math.abs(r - bg[0]), Math.abs(g - bg[1]), Math.abs(b - bg[2]))
          if (delta > maxDelta) maxDelta = delta
          samples.push({ xFrac, dy, y, rgb: [r, g, b], delta })
        }
      }
      return { maxDelta, samples }
    },
    { b64: base64, box: rect, dpr: DPR, bg: expectedBg },
  )
}

export async function checkDistortionWave(browser, baseUrl) {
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
        return Boolean(s && s.renderCount > prev + 1 && s.workClaims > 0)
      },
      { timeout: 5000 },
      initialRenders,
    )
    await sleep(160)
    const cornerCheck = await sampleMidWaveCornerDeltas(page, '.wave-color-player', [20, 19, 30])
    assert.ok(
      cornerCheck.maxDelta <= 10,
      `DistortionWave corner bleed beyond border-radius: ${JSON.stringify(cornerCheck.corners)}`,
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

    const lagoonPrev = await page.evaluate(() => window.__munari.gpuStats('distortion-wave').renderCount)
    await page.evaluate(() => {
      const sheet = document.querySelector('.wave-sheet')
      const el = document.querySelector('.wave-color-player')
      if (!(sheet instanceof HTMLElement) || !el) return
      const basePad = Number.parseFloat(getComputedStyle(sheet).paddingTop) || 0
      const baseBottom = el.getBoundingClientRect().bottom
      const frac = ((baseBottom % 1) + 1) % 1
      const delta = ((0.6875 - frac) + 1) % 1
      sheet.style.paddingTop = `${basePad + delta}px`
    })
    await page.click('[aria-label="Lagoon"]')
    await page.waitForFunction(
      () => document.querySelector('.wave-color-name')?.textContent === 'Lagoon',
      { timeout: 5000 },
    )
    await sleep(80)
    const lagoonStartedRenders = await page.evaluate(() => window.__munari.gpuStats('distortion-wave').renderCount)
    await page.waitForFunction(
      (prev) => {
        const s = window.__munari?.gpuStats?.('distortion-wave')
        return Boolean(s && s.renderCount > prev && s.workClaims > 0)
      },
      { timeout: 5000 },
      lagoonStartedRenders,
    )
    const buildupEdgeCheck = await sampleSubpixelBottomEdgeDeltas(page, '.wave-color-player', [20, 19, 30])
    assert.ok(
      buildupEdgeCheck.maxDelta <= 10,
      `DistortionWave subpixel bottom border leak during buildup: ${JSON.stringify(buildupEdgeCheck.samples)}`,
    )
    await page.waitForFunction(
      (prev) => {
        const s = window.__munari?.gpuStats?.('distortion-wave')
        return Boolean(s && s.renderCount > prev && s.workClaims === 0)
      },
      { timeout: 10_000 },
      lagoonPrev,
    )
    await page.evaluate(() => {
      const sheet = document.querySelector('.wave-sheet')
      if (sheet instanceof HTMLElement) sheet.style.paddingTop = ''
    })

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
      cornerMaxDelta: cornerCheck.maxDelta,
      buildupEdgeMaxDelta: buildupEdgeCheck.maxDelta,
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

export async function checkRefraction(browser, baseUrl) {
  const { page, threeUrls, errors } = await openWave3Page(browser, `${baseUrl}/?scene=refraction&bare=1`)
  try {
    await page.waitForFunction(
      () => {
        const s = window.__munari?.gpuStats?.('refraction')
        return Boolean(s && s.renderCount > 0 && document.querySelector('.refraction-doc[data-doc="I"]'))
      },
      { timeout: 20_000 },
    )
    await page.evaluate(() => document.fonts.ready)
    await sleep(350)
    const idleInitial = await assertZeroIdle(page, 'Refraction initial t=0', 'refraction')

    await page.click('.refraction-formbtn:nth-child(2)')
    await page.waitForFunction(
      () => document.querySelector('.refraction-formbtn:nth-child(2)')?.hasAttribute('data-on'),
      { timeout: 5000 },
    )

    const beforeLiftRenders = await page.evaluate(() => window.__munari.gpuStats('refraction').renderCount)
    await page.evaluate(() => {
      const input = document.querySelector('.refraction-scrub')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, '0.45')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await page.waitForFunction(
      (prev) => {
        const s = window.__munari?.gpuStats?.('refraction')
        const slot = document.querySelector('[data-gpu-page-slot]')
        return Boolean(
          s &&
            s.renderCount > prev &&
            slot &&
            getComputedStyle(slot).visibility === 'hidden',
        )
      },
      { timeout: 10_000 },
      beforeLiftRenders,
    )
    const midCrossingRenders = await page.evaluate(() => window.__munari.gpuStats('refraction').renderCount)

    await page.click('.refraction-cross')
    await page.waitForFunction(
      () => {
        const arrivingTitle = document.querySelector('.refraction-arriving-host .refraction-title')
        const s = window.__munari?.gpuStats?.('refraction')
        return Boolean(arrivingTitle?.textContent === 'Il cerchio' && s && s.workClaims === 0)
      },
      { timeout: 10_000 },
    )
    const idleAfterLand = await assertZeroIdle(page, 'Refraction landed t=1', 'refraction')

    assert.deepEqual(threeUrls, [], `refraction unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `refraction wave3 errors: ${errors.join('; ')}`)
    return {
      liftedFrames: midCrossingRenders - beforeLiftRenders,
      landedTitle: 'Il cerchio',
      idleInitial,
      idleAfterLand,
      zeroThreeModules: true,
    }
  } finally {
    await page.close()
  }
}
