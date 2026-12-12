// CandidateCopy check for `gate:gpu-wave3` — the Copy button lifts the
// code block through an exclusive ElementSurface: the page writes the block
// once, the scene draws its copy while the holder is held, and the landed
// holder gets back its own visibility, inert and aria-hidden.

import assert from 'node:assert/strict'
import { openGatePage } from '../gpuGatePage.mjs'
import { assertZeroIdle, sleep, waitForGpuCanvas } from './helpers.mjs'

export async function checkCandidateCopy(browser, baseUrl) {
  const { page, threeUrls, errors } = await openGatePage(browser, `${baseUrl}/?scene=candidates&candidate=copy&bare=1`)
  try {
    await page.waitForSelector('.cand-code-bar .cand-btn', { timeout: 10_000 })
    await sleep(150)

    await page.click('.cand-code-bar .cand-btn')
    await waitForGpuCanvas(page, 'candidate-copy', 'Copy button lift', () => {
      const held = document.querySelector('.cand-code-holder')?.hasAttribute('data-munari-held')
      const s = window.__munari?.gpuStats?.('candidate-copy')
      return Boolean(held && s && s.renderCount > 0)
    })
    // The library's copy of the block carries data-api-snapshot; the scene writes the block itself once.
    const codeBlocks = await page.$$eval('.cand-code:not([data-api-snapshot])', (blocks) => blocks.length)
    assert.equal(codeBlocks, 1, `CandidateCopy must write its code block once, found ${codeBlocks}`)
    await waitForGpuCanvas(
      page,
      'candidate-copy',
      'Copy button landing',
      () => !document.querySelector('.cand-code-holder')?.hasAttribute('data-munari-held'),
    )
    const restored = await page.$eval('.cand-code-holder', (holder) => ({
      visibility: holder.style.visibility, inert: holder.inert, ariaHidden: holder.getAttribute('aria-hidden'),
    }))
    assert.deepEqual(restored, { visibility: '', inert: false, ariaHidden: null }, 'The landed code block must get back what it had before the flight')
    const hintText = await page.$eval('.cand-hint', (el) => el.textContent)
    assert.ok(hintText?.includes('Copied 1 time'), `Expected Copied 1 time, got ${hintText}`)

    const idleAfter = await assertZeroIdle(page, 'CandidateCopy settled', 'candidate-copy')
    assert.deepEqual(threeUrls, [], `candidates&candidate=copy unexpectedly requested Three.js: ${threeUrls.join(', ')}`)
    assert.deepEqual(errors, [], `candidates&candidate=copy errors: ${errors.join('; ')}`)
    return { copied: 1, codeBlocks, idleAfter, zeroThreeModules: true }
  } finally {
    await page.close()
  }
}
