// Selection highlight — the page's own highlight marks a selection the glass
// cannot draw.
//
// The Selection scene made `::selection` transparent unconditionally, so in
// Safari and Firefox, where WebGPU was unavailable and no glass drew, a
// 90-character selection left the page unmarked (2026-12-15).
//
// Screenshots hide every canvas, so the pixels measured are the page's own;
// a glass bead drawn over a transparent highlight cannot pass for one. The
// scene learns that the glass cannot draw from a status the Surface
// publishes after mounting, so the check waits for that status first.

import assert from 'node:assert/strict'

// A highlight repaints the background behind every glyph, most of a line's
// glyph box; a transparent highlight changes none of it.
const MIN_HIGHLIGHT_SHARE = 0.25
// Longer than the Surface takes to publish a refusal after mounting.
const STATUS_SETTLE_MS = 500

/** Drags across the first paragraph and requires its first words to change under the page's highlight. */
export async function checkSelectionHighlight(page) {
  const firstWords = await page.evaluate(() => {
    const text = document.querySelector('.sel-prose p').firstChild
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 12)
    const r = range.getClientRects()[0]
    return {
      from: { x: Math.round(r.left + 1), y: Math.round(r.top + r.height / 2) },
      clip: { x: Math.ceil(r.left + 2), y: Math.ceil(r.top + 2), width: Math.floor(r.width - 4), height: Math.floor(r.height - 4) },
    }
  })
  const grab = async () => {
    await page.evaluate(() => { for (const c of document.querySelectorAll('canvas')) c.style.visibility = 'hidden' })
    try {
      return await page.screenshot({ clip: firstWords.clip, encoding: 'base64', captureBeyondViewport: false })
    } finally {
      await page.evaluate(() => { for (const c of document.querySelectorAll('canvas')) c.style.visibility = '' })
    }
  }
  await new Promise((resolve) => setTimeout(resolve, STATUS_SETTLE_MS))
  const before = await grab()
  const { from } = firstWords
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 6; i++) await page.mouse.move(from.x + (300 * i) / 6, from.y + (40 * i) / 6)
  await page.mouse.up()
  const selected = await page.evaluate(() => (window.getSelection()?.toString() ?? '').trim().length)
  assert.ok(selected >= 5, `A drag over the prose selected ${selected} characters`)
  const share = await page.evaluate(async ({ a, b }) => {
    const decode = async (b64) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data
    }
    const [x, y] = await Promise.all([decode(a), decode(b)])
    let changed = 0
    for (let i = 0; i < x.length; i += 4) {
      if (Math.abs(y[i] - x[i]) + Math.abs(y[i + 1] - x[i + 1]) + Math.abs(y[i + 2] - x[i + 2]) >= 24) changed += 1
    }
    return changed / (x.length / 4)
  }, { a: before, b: await grab() })
  assert.ok(
    share >= MIN_HIGHLIGHT_SHARE,
    `The selected words show no highlight: ${(share * 100).toFixed(1)}% of their pixels changed, under ${MIN_HIGHLIGHT_SHARE * 100}%`,
  )
}
