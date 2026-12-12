// Selection bead on an offset canvas — the bead must land on the selected words
// when the selection canvas does not sit at the viewport origin.
//
// The scene's canvas wraps the centred prose, so it starts well inside the
// viewport. A pose that forgot the canvas's own offset drew the bead that far
// from its words (70.8, 35.5 px at offset 73, 41; m2, 2026-12-11).
//
// The bead's centre is the centroid of the pixels it changes, each counted
// once. Weighting each pixel by how much its colour changed let the text the
// bead refracts decide the centre: a layer on the prose changed glyph
// rasterisation and moved that centre 23 px while the bead's own pixels moved
// under 0.3 px (m2 and CI, 2026-12-12).

import assert from 'node:assert/strict'
import { DPR, assertZeroIdle, waitForGpuFrameAfter } from './helpers.mjs'

// The canvas must start at least this far from the viewport origin on each
// axis, so a pose that forgot its offset would miss the words by more than
// MAX_BEAD_DRIFT_PX. The bead's shadow and caustic move the drawn centre by
// about 1 px (m2 and CI, 2026-12-12).
const MIN_CANVAS_OFFSET_PX = 40
const MAX_BEAD_DRIFT_PX = 16

/**
 * Selects words on the selection canvas, which starts off the viewport
 * origin, and measures where the bead lands: the centre of the pixels the
 * bead changes must sit on the centre of the selected words.
 */
export async function checkSelectionOnOffsetCanvas(page) {
  const started = performance.now()
  const canvasOffset = await page.evaluate(() => {
    const canvas = document.querySelector('.sel-prose')?.closest('div:has(> canvas)')?.querySelector(':scope > canvas')
    if (!canvas) return null
    const r = canvas.getBoundingClientRect()
    return { x: r.left, y: r.top }
  })
  assert.ok(canvasOffset && canvasOffset.x >= MIN_CANVAS_OFFSET_PX && canvasOffset.y >= MIN_CANVAS_OFFSET_PX, `The selection canvas must start at least ${MIN_CANVAS_OFFSET_PX} px from the viewport origin; it starts at ${JSON.stringify(canvasOffset)}`)

  const words = await page.evaluate(() => {
    const text = document.querySelector('.sel-prose-holder .sel-prose p')?.firstChild
    if (!text || text.nodeType !== Node.TEXT_NODE) return null
    const range = document.createRange()
    range.setStart(text, 4)
    range.setEnd(text, 40)
    const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1)
    if (rects.length === 0) return null
    let area = 0
    let cx = 0
    let cy = 0
    const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
    for (const r of rects) {
      const a = r.width * r.height
      area += a
      cx += (r.left + r.width / 2) * a
      cy += (r.top + r.height / 2) * a
      box.left = Math.min(box.left, r.left)
      box.top = Math.min(box.top, r.top)
      box.right = Math.max(box.right, r.right)
      box.bottom = Math.max(box.bottom, r.bottom)
    }
    return { cx: cx / area, cy: cy / area, box }
  })
  assert.ok(words, 'Missing the first selection paragraph text')
  const pad = 120
  const clip = {
    x: Math.max(0, Math.floor(words.box.left - pad)),
    y: Math.max(0, Math.floor(words.box.top - pad)),
    width: Math.ceil(words.box.right - words.box.left + pad * 2),
    height: Math.ceil(words.box.bottom - words.box.top + pad * 2),
  }
  const grab = async () => Buffer.from(await page.screenshot({ clip, captureBeyondViewport: false })).toString('base64')
  const unselected = await grab()
  const select = () => page.evaluate(() => {
    const text = document.querySelector('.sel-prose-holder .sel-prose p').firstChild
    const range = document.createRange()
    range.setStart(text, 4)
    range.setEnd(text, 40)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await waitForGpuFrameAfter(page, 'selection', 'Selection bead on the offset canvas', select, () => (window.getSelection()?.toString().length ?? 0) > 30)
  await assertZeroIdle(page, 'Selection bead on the offset canvas', 'selection')
  const selected = await grab()
  await page.evaluate(() => window.getSelection()?.removeAllRanges())

  const drawn = await page.evaluate(async ({ a, b, dpr }) => {
    const decode = async (b64) => {
      const img = new Image()
      img.src = `data:image/png;base64,${b64}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0, 0, c.width, c.height)
    }
    const [before, after] = await Promise.all([decode(a), decode(b)])
    let changed = 0
    let sx = 0
    let sy = 0
    for (let i = 0; i < before.data.length; i += 4) {
      const d = Math.abs(after.data[i] - before.data[i]) + Math.abs(after.data[i + 1] - before.data[i + 1]) + Math.abs(after.data[i + 2] - before.data[i + 2])
      if (d < 24) continue
      const p = i / 4
      changed += 1
      sx += p % before.width
      sy += Math.floor(p / before.width)
    }
    return changed === 0 ? null : { cx: sx / changed / dpr, cy: sy / changed / dpr, changed }
  }, { a: unselected, b: selected, dpr: DPR })
  assert.ok(drawn, 'The bead changed no pixels on the offset canvas')
  const drift = { x: clip.x + drawn.cx - words.cx, y: clip.y + drawn.cy - words.cy }
  assert.ok(
    Math.abs(drift.x) <= MAX_BEAD_DRIFT_PX && Math.abs(drift.y) <= MAX_BEAD_DRIFT_PX,
    `Selection bead must sit on the selected words when the canvas is offset by ${JSON.stringify(canvasOffset)}; it is off by ${JSON.stringify(drift)} px`,
  )
  return {
    canvasOffset,
    drift: { x: Number(drift.x.toFixed(1)), y: Number(drift.y.toFixed(1)) },
    elapsedMs: Math.round(performance.now() - started),
  }
}
