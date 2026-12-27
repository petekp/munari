// macOS selection colors — compare CSS observations with native paint.
// Two macOS preferences can share a light SelectedItem and paint different
// dark selections. Recheck both pairs when Chromium's system colors change.
// Run on a Mac with CHROME_PATH set to the build under test.

import assert from 'node:assert/strict'
import { launchPixelChrome, requireChrome } from '../findChrome.mjs'
import { decodePng } from '../quality/png.mjs'

if (process.platform !== 'darwin') throw new Error('The native highlight comparison requires macOS')

// Decision #91. These command-line defaults affect the test process only.
const pairs = [
  ['0.847059 0.847059 0.862745 Graphite', '0.59 0.59 0.59 Other'],
  ['1.0 0.733333 0.721569 Red', '0.88 0.22 0.24 Other'],
]

async function observe(preference) {
  const browser = await launchPixelChrome(1, {
    executablePath: requireChrome(), headless: true,
    args: ['--window-size=650,590', '--hide-scrollbars', '-AppleHighlightColor', preference],
  })
  try {
    const page = await browser.newPage()
    await page.setContent('<!doctype html><meta name="color-scheme" content="dark"><input aria-label="Probe" type="text" style="font:32px monospace;width:500px;height:65px">')
    const { css, left, top } = await page.evaluate(() => {
      const field = document.querySelector('input')
      field.value = ' '.repeat(20)
      field.focus()
      field.select()
      const swatch = document.createElement('div')
      document.body.append(swatch)
      const read = scheme => {
        swatch.style.cssText = 'color-scheme:' + scheme + ';color:SelectedItem;background-color:Highlight'
        const style = getComputedStyle(swatch)
        return { item: style.color, highlight: style.backgroundColor }
      }
      const css = { light: read('light'), dark: read('dark'), selection: getComputedStyle(field, '::selection').backgroundColor }
      const { left, top } = field.getBoundingClientRect()
      return { css, left, top }
    })
    const { data, width } = decodePng(Buffer.from(await page.screenshot()))
    const colors = new Set()
    for (let y = top + 25; y < top + 40; y++) {
      for (let x = left + 20; x < left + 180; x++) {
        const index = (y * width + x) * 4
        colors.add(data.slice(index, index + 3).join(','))
      }
    }
    assert.equal(colors.size, 1, 'Expected a solid highlight inside the selected spaces')
    return { version: await browser.version(), preference, css, native: [...colors][0] }
  } finally {
    await browser.close()
  }
}

for (const [preset, custom] of pairs) {
  const first = await observe(preset)
  const second = await observe(custom)
  assert.notEqual(first.native, second.native, 'These preferences no longer produce distinct native selections')
  const cssDistinguishes = JSON.stringify(first.css) !== JSON.stringify(second.css)
  console.log(JSON.stringify({ first, second, cssDistinguishes }))
}
