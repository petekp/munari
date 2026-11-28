// Wave 3E checks (`Distortion Wave` and `Refraction`) for `gate:gpu-wave3`.

import assert from 'node:assert/strict'
import { assertZeroIdle, openWave3Page, sleep } from './helpers.mjs'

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
