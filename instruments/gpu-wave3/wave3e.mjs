// Wave 3E checks (`Distortion Wave` and `Refraction`) for `gate:gpu-wave3`.

import assert from 'node:assert/strict'
import { openGatePage } from '../gpuGatePage.mjs'
import { DPR, assertZeroIdle, sleep, waitForGpuCanvas, waitForGpuFrameAfter } from './helpers.mjs'

// ── page clock ─────────────────────────────────────────────
// The wave reads `performance.now()`, so a sleep cannot choose the frame a
// check samples: under CI's SwiftShader the screenshot outlasted the rest of
// the wave (run 46481275543, workClaims 1 -> 0 across the corner capture).
// The gate holds the page clock before a wave starts and moves it by exact
// steps, so each sample sees the same wave time on any renderer, at the
// buildup speed the lab ships. Frames keep drawing while the clock is held,
// because the wave keeps its work claim until its time runs out.

// Wave time of each sample. 320 ms is in the 1800 ms Papaya wave's flight,
// where the band crosses the corners. 140 ms is the end of the Lagoon player's
// shipped 145 ms buildup, where the pull that bends its bottom edge peaks
// (distortionWaveLaw.ts `pull`).
const MID_WAVE_MS = 320
const LATE_BUILDUP_MS = 140

async function installPageClock(page) {
  await page.evaluate(() => {
    const realNow = performance.now.bind(performance)
    let held = null
    let offset = 0
    performance.now = () => held ?? realNow() - offset
    window.__gatePageClock = {
      hold() {
        held = realNow() - offset
      },
      advance(ms) {
        held += ms
      },
      release() {
        offset = realNow() - held
        held = null
      },
    }
  })
}

async function waitForWaveFrames(page, count) {
  const prev = await page.evaluate(() => window.__munari.gpuStats('distortion-wave').renderCount)
  await waitForGpuCanvas(
    page,
    'distortion-wave',
    'Wave frames',
    (p, n) => {
      const s = window.__munari?.gpuStats?.('distortion-wave')
      return Boolean(s && s.renderCount >= p + n && s.workClaims > 0)
    },
    { args: [prev, count] },
  )
}

// Starts a held-clock wave with `click`, then shows the frame `waveMs` into it.
async function showWaveAt(page, click, waveMs) {
  await page.evaluate(() => window.__gatePageClock.hold())
  await click()
  await waitForWaveFrames(page, 2)
  await page.evaluate((ms) => window.__gatePageClock.advance(ms), waveMs)
  await waitForWaveFrames(page, 2)
}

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
  const { page, threeUrls, errors } = await openGatePage(browser, `${baseUrl}/?scene=distortion-wave&bare=1`)
  try {
    await waitForGpuCanvas(page, 'distortion-wave', 'DistortionWave first frame', () => {
      const s = window.__munari?.gpuStats?.('distortion-wave')
      return Boolean(s && s.renderCount > 0)
    })
    const idleInitial = await assertZeroIdle(page, 'DistortionWave initial', 'distortion-wave')
    const initialRenders = await page.evaluate(() => window.__munari.gpuStats('distortion-wave').renderCount)

    await installPageClock(page)
    await showWaveAt(page, () => page.click('[aria-label="Papaya"]'), MID_WAVE_MS)
    const cornerCheck = await sampleMidWaveCornerDeltas(page, '.wave-color-player', [20, 19, 30])
    await page.evaluate(() => window.__gatePageClock.release())
    assert.ok(
      cornerCheck.maxDelta <= 10,
      `DistortionWave corner bleed beyond border-radius: ${JSON.stringify(cornerCheck.corners)}`,
    )

    await waitForGpuCanvas(
      page,
      'distortion-wave',
      'DistortionWave swatch wave',
      (prev) => {
        const s = window.__munari?.gpuStats?.('distortion-wave')
        return Boolean(s && s.renderCount > prev && s.workClaims === 0)
      },
      { args: [initialRenders] },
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
    const buildupMs = await page.evaluate(() => Number(document.querySelector('.wave-color-player')?.getAttribute('data-wave-buildup-duration')))
    assert.ok(buildupMs > LATE_BUILDUP_MS, `Lagoon buildup ${buildupMs} ms ends before the ${LATE_BUILDUP_MS} ms sample`)
    await showWaveAt(page, () => page.click('[aria-label="Lagoon"]'), LATE_BUILDUP_MS)
    assert.equal(await page.evaluate(() => document.querySelector('.wave-color-name')?.textContent), 'Lagoon')
    const buildupEdgeCheck = await sampleSubpixelBottomEdgeDeltas(page, '.wave-color-player', [20, 19, 30])
    await page.evaluate(() => window.__gatePageClock.release())
    assert.ok(
      buildupEdgeCheck.maxDelta <= 10,
      `DistortionWave subpixel bottom border leak during buildup: ${JSON.stringify(buildupEdgeCheck.samples)}`,
    )
    await waitForGpuCanvas(
      page,
      'distortion-wave',
      'DistortionWave Lagoon wave',
      (prev) => {
        const s = window.__munari?.gpuStats?.('distortion-wave')
        return Boolean(s && s.renderCount > prev && s.workClaims === 0)
      },
      { args: [lagoonPrev] },
    )
    await page.evaluate(() => {
      const sheet = document.querySelector('.wave-sheet')
      if (sheet instanceof HTMLElement) sheet.style.paddingTop = ''
    })

    // A page-wide wave docks its parked capture inside the wave overlay, above
    // the page. A real click on a control under it must still reach the page
    // (parking.ts setParkedHittable). On 2026-12-07 it landed in the parked copy on native.
    await page.evaluate(() => window.__gatePageClock.hold())
    await page.click('.wave-theme')
    await page.waitForFunction(
      () => document.querySelector('.wave-page')?.getAttribute('data-theme') === 'light',
      { timeout: 5000 },
    )
    await waitForWaveFrames(page, 2)
    const pageHit = await page.evaluate(() => {
      const swatch = document.querySelector('[aria-label="Papaya"]:not(.wave-overlay *)')
      if (!swatch) return null
      const r = swatch.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      const hit = document.elementFromPoint(x, y)
      return { x, y, tag: hit?.tagName ?? null, inOverlay: Boolean(hit?.closest('.wave-overlay')), label: hit?.closest('[aria-label]')?.getAttribute('aria-label') ?? null }
    })
    assert.ok(
      pageHit && !pageHit.inOverlay && pageHit.label === 'Papaya',
      `DistortionWave: a click during the page wave must reach the page, not the wave's parked copy: ${JSON.stringify(pageHit)}`,
    )
    await waitForGpuFrameAfter(page, 'distortion-wave', 'DistortionWave theme wave', async () => {
      await page.mouse.click(pageHit.x, pageHit.y)
      await page.waitForFunction(
        () => document.querySelector('.wave-color-name:not(.wave-overlay *)')?.textContent === 'Papaya',
        { timeout: 5000 },
      )
      await page.evaluate(() => window.__gatePageClock.release())
    }, () => window.__munari?.gpuStats?.('distortion-wave')?.workClaims === 0)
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
  const { page, threeUrls, errors } = await openGatePage(browser, `${baseUrl}/?scene=refraction&bare=1`)
  try {
    await waitForGpuCanvas(page, 'refraction', 'Refraction first frame', () => {
      const s = window.__munari?.gpuStats?.('refraction')
      return Boolean(s && s.renderCount > 0 && document.querySelector('.refraction-doc[data-doc="I"]'))
    })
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
    // A crossing parked mid-way may keep drawing (CI Linux, 2026-12-12: 2 work
    // claims, 63 frames in 6 s), so this wait asks for a frame drawn after the
    // scrub, not a settled canvas.
    await waitForGpuCanvas(
      page,
      'refraction',
      'Refraction lift',
      (prev) => {
        const s = window.__munari?.gpuStats?.('refraction')
        const slot = document.querySelector('[data-gpu-page-slot]')
        return Boolean(s && s.renderCount > prev && slot && getComputedStyle(slot).visibility === 'hidden')
      },
      { args: [beforeLiftRenders] },
    )
    const midCrossingRenders = await page.evaluate(() => window.__munari.gpuStats('refraction').renderCount)

    await waitForGpuFrameAfter(page, 'refraction', 'Refraction landing', () => page.click('.refraction-cross'), () => {
      const arrivingTitle = document.querySelector('.refraction-arriving-host .refraction-title')
      const crossing = document.querySelector('.refraction-cross')?.disabled ?? true
      const s = window.__munari?.gpuStats?.('refraction')
      return Boolean(arrivingTitle?.textContent === 'Il cerchio' && !crossing && s && s.workClaims === 0)
    })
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
