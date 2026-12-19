// Copy fallback check — the tweak panel part of gate:lab-interactions that
// makes the clipboard refuse Copy and checks the dialog showing the values.
//
// The law: the values open in a modal dialog that takes focus with its text
// selected and leaves Reset and Copy still, and Escape or Done closes only
// the dialog and returns focus to Copy. When the clipboard refused Copy, the
// box of values under the buttons lifted them 152 px (Plume, m2, 1280x900,
// 2026-12-18). On CI, Marble Hand's closed dialog stayed in the page over 2 s
// after Escape (run 50420765004), so the check judges the dialog by whether
// it shows, and waits for a closed one to leave the page before going on.
//
// Ownership: tweakPanel.mjs opens the panel and runs this check before the
// Reset check; CopyFallbackDialog.tsx owns the dialog.

/**
 * Makes the clipboard refuse Copy, then requires the values to open in a
 * modal dialog that takes focus with its text selected and leaves Reset and
 * Copy still, and requires Escape and Done to close only the dialog and give
 * focus back to Copy. `readyTimeoutMs` bounds the wait for a closed dialog to
 * leave the page.
 */
export async function checkCopyFallback(page, scene, problems, readyTimeoutMs) {
  const COPY = '.tweak-panel-footer [data-tweak-copy]'
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true,
    value: { writeText: () => Promise.reject(new Error('denied')) } }))
  const read = () => page.evaluate((copySelector) => {
    const fallback = document.querySelector('.tweak-panel-copy-fallback')
    const box = fallback?.querySelector('textarea')
    const reset = document.querySelector('.tweak-panel-footer > .tweak-panel-actions > button:first-child')
    return {
      shown: Boolean(fallback?.checkVisibility()),
      boxFocused: Boolean(box) && document.activeElement === box,
      allSelected: Boolean(box?.value) && box.selectionStart === 0 && box.selectionEnd === box.value.length,
      copyFocused: document.activeElement === document.querySelector(copySelector),
      panelOpen: document.querySelector('.tweak-panel')?.hidden === false,
      tops: [reset, document.querySelector(copySelector)].map((button) => button?.getBoundingClientRect().top ?? null),
    }
  }, COPY)
  const fallbackHidden = () => page.waitForFunction(() => !document.querySelector('.tweak-panel-copy-fallback')?.checkVisibility(),
    { timeout: 2_000 }).catch(() => {})
  const fallbackLeftPage = async () => {
    const left = await page.waitForFunction(() => !document.querySelector('.tweak-panel-copy-fallback'), { timeout: readyTimeoutMs })
      .then(() => true, () => false)
    if (!left) problems.push(`${scene}: the closed copy fallback stayed in the page, so Copy could not open it again`)
    return left
  }
  const openFallback = async () => {
    if (!await fallbackLeftPage()) return null
    await page.focus(COPY)
    await page.keyboard.press('Enter')
    await page.waitForSelector('.tweak-panel-copy-fallback', { visible: true, timeout: readyTimeoutMs }).catch(() => {})
    return read()
  }
  const before = await read()
  const shown = await openFallback()
  if (!shown) return
  if (!shown.shown) {
    problems.push(`${scene}: Copy with the clipboard refused showed no copy fallback`)
    return
  }
  if (!shown.boxFocused || !shown.allSelected) {
    problems.push(`${scene}: the copy fallback opened without its values focused and selected`)
  }
  if (shown.tops.some((top, index) => top !== before.tops[index])) {
    problems.push(`${scene}: the tweak panel's Reset and Copy moved from ${before.tops.join(', ')} to ${shown.tops.join(', ')} while the copy fallback showed`)
  }
  const resetTookFocus = await page.evaluate(() => {
    const reset = document.querySelector('.tweak-panel-footer > .tweak-panel-actions > button:first-child')
    const box = document.querySelector('.tweak-panel-copy-fallback textarea')
    reset?.focus()
    const took = document.activeElement === reset
    box?.focus()
    return took
  })
  if (resetTookFocus) {
    problems.push(`${scene}: Reset could take focus while the copy fallback showed, so the panel behind it was not inert`)
  }
  await page.keyboard.press('Escape')
  await fallbackHidden()
  const afterEscape = await read()
  if (afterEscape.shown || !afterEscape.panelOpen || !afterEscape.copyFocused) {
    problems.push(`${scene}: Escape in the copy fallback left ${JSON.stringify({ fallbackShown: afterEscape.shown, panelOpen: afterEscape.panelOpen, copyFocused: afterEscape.copyFocused })}, not the fallback closed, the panel open and focus on Copy`)
  }
  if ((await openFallback())?.shown) {
    await page.click('.tweak-panel-copy-fallback button[type="submit"]')
    await fallbackHidden()
    const afterDone = await read()
    if (afterDone.shown || !afterDone.panelOpen || !afterDone.copyFocused) {
      problems.push(`${scene}: Done in the copy fallback left ${JSON.stringify({ fallbackShown: afterDone.shown, panelOpen: afterDone.panelOpen, copyFocused: afterDone.copyFocused })}, not the fallback closed, the panel open and focus on Copy`)
    }
    await fallbackLeftPage()
  }
  await page.evaluate(() => { delete navigator.clipboard })
}
