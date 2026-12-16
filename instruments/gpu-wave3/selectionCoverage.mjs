// Selection bead coverage — a selection of the whole page puts glass over
// every line of the prose.
//
// The scene kept the first 8 rects `range.getClientRects()` returned and
// drew nothing when the range reached outside the prose. Select-all, the
// keyboard's way to select, left all 12 lines selected with the page's
// highlight made transparent and no glass over any of them (2026-12-15).
//
// Each line's share of changed pixels is measured between the unselected
// and the selected page, inside the line's glyph box. The same rects also
// held whole elements' border boxes, which turned a selection across a
// paragraph into one slab; the blank space beside a paragraph's short last
// line stays clear of the glass only when the bead follows the text.
//
// `getComputedStyle(el, '::selection')` reads transparent for Chrome's
// default highlight too, so the page highlight is checked in pixels, with
// the scene's canvas hidden.
//
// The paper also sat 520 px wide at the left edge of a 1280 px page and ran
// 712 px wide on a 390 px phone, both only where the canvas wraps it.

import assert from 'node:assert/strict'
import { assertZeroIdle, waitForGpuFrameAfter } from './helpers.mjs'

// The glass tints the paper behind every glyph it covers, and its rim and
// shadow add more; a line the bead misses changes nothing.
const MIN_COVERED_SHARE = 0.25
// Blank paper this far right of a short line's end is past the glass's
// weld and its cast shadow.
const CLEAR_OF_GLASS_PX = 60
const MAX_UNCOVERED_SHARE = 0.05
const PHONE = { width: 360, height: 740 }
// The same phone turned sideways: the screen a paper runs past. Upright, the
// 17 px phone type fits the whole paper on screen.
const PHONE_SIDEWAYS = { width: PHONE.height, height: PHONE.width }
// One CSS pixel covers subpixel centring.
const MAX_CENTRE_OFFSET_PX = 1

/** Clears the selection and waits for the bead's fade-out to finish, so the next baseline has no glass in it. */
async function clearSelection(page, label) {
  // Clearing an empty selection draws nothing, and a request must draw.
  const selected = await page.evaluate(() => !(window.getSelection()?.isCollapsed ?? true))
  const request = selected ? () => page.evaluate(() => window.getSelection()?.removeAllRanges()) : undefined
  return assertZeroIdle(page, label, 'selection', request)
}

/** Screenshots each clip with the scene's canvas hidden, which leaves the page as the visitor's browser paints it. */
async function grabWithoutCanvas(page, clips) {
  await page.evaluate(() => { for (const c of document.querySelectorAll('.sel-app canvas')) c.style.visibility = 'hidden' })
  try {
    const out = []
    for (const clip of clips) out.push(await page.screenshot({ clip, encoding: 'base64', captureBeyondViewport: false }))
    return out
  } finally {
    await page.evaluate(() => { for (const c of document.querySelectorAll('.sel-app canvas')) c.style.visibility = '' })
  }
}

async function changedShares(page, pairs) {
  return page.evaluate(async (pairs) => {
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
    const out = []
    for (const [a, b] of pairs) {
      const [before, after] = await Promise.all([decode(a), decode(b)])
      let changed = 0
      for (let i = 0; i < before.length; i += 4) {
        const delta = Math.abs(after[i] - before[i]) + Math.abs(after[i + 1] - before[i + 1]) + Math.abs(after[i + 2] - before[i + 2])
        if (delta >= 24) changed += 1
      }
      out.push(changed / (before.length / 4))
    }
    return out
  }, pairs)
}

/** Selects from the heading into the second paragraph and requires the paper beside the first paragraph's short last line to stay clear. */
export async function checkSelectionFollowsTheText(page) {
  await clearSelection(page, 'Selection cleared before the cross-paragraph check')
  const { blank, lastLine } = await page.evaluate((clear) => {
    const text = document.querySelector('.sel-prose p').firstChild
    const end = document.createRange()
    end.setStart(text, text.length - 1)
    end.setEnd(text, text.length)
    const last = end.getClientRects()[0]
    const paragraph = document.querySelector('.sel-prose p').getBoundingClientRect()
    const x = Math.ceil(last.right + clear)
    const top = Math.ceil(last.top + 2)
    const height = Math.floor(last.height - 4)
    return {
      blank: { x, y: top, width: Math.floor(paragraph.right - 4 - x), height },
      lastLine: { x: Math.ceil(paragraph.left + 2), y: top, width: Math.floor(last.right - paragraph.left - 4), height },
    }
  }, CLEAR_OF_GLASS_PX)
  assert.ok(blank.width >= 40, `The first paragraph's last line must leave blank paper for this check; it leaves ${blank.width} px`)
  const grab = async () => [
    await page.screenshot({ clip: blank, encoding: 'base64', captureBeyondViewport: false }),
    await page.screenshot({ clip: lastLine, encoding: 'base64', captureBeyondViewport: false }),
  ]
  const unselected = await grab()
  await waitForGpuFrameAfter(
    page, 'selection', 'Selection bead from the heading into the second paragraph',
    () => page.evaluate(() => {
      const heading = document.querySelector('.sel-prose h2').firstChild
      const second = document.querySelectorAll('.sel-prose p')[1].firstChild
      const range = document.createRange()
      range.setStart(heading, 3)
      range.setEnd(second, 20)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }),
    () => (window.getSelection()?.toString().length ?? 0) > 200,
  )
  await assertZeroIdle(page, 'Selection bead from the heading into the second paragraph', 'selection')
  const selected = await grab()
  const [blankShare, lastLineShare] = await changedShares(page, [[unselected[0], selected[0]], [unselected[1], selected[1]]])
  await clearSelection(page, 'Selection cleared after the cross-paragraph check')
  assert.ok(lastLineShare >= MIN_COVERED_SHARE, `The glass must cover the selected last line of the first paragraph; ${(lastLineShare * 100).toFixed(1)}% of it changed`)
  assert.ok(blankShare <= MAX_UNCOVERED_SHARE, `The glass must follow the selected text, not the paragraph's box; ${(blankShare * 100).toFixed(1)}% of the blank paper beside its last line changed`)
  return { blankShare: Number(blankShare.toFixed(3)), lastLineShare: Number(lastLineShare.toFixed(3)) }
}

/** Requires the paper centred on a desktop page, inside a phone's width, and from its top edge down on a phone turned sideways, with the canvas wrapping it. */
export async function checkSelectionLayout(page) {
  const measure = () => page.evaluate(() => {
    const paper = document.querySelector('.sel-prose').getBoundingClientRect()
    const scroller = document.querySelector('.sel-page')
    scroller.scrollTop = 0
    const box = scroller.getBoundingClientRect()
    return {
      centreOffset: (paper.left + paper.right) / 2 - scroller.clientWidth / 2 - box.left,
      overflow: scroller.scrollWidth - scroller.clientWidth,
      aboveTop: box.top - paper.top,
      paperHeight: Math.round(paper.height),
      taller: paper.height > scroller.clientHeight,
      wrapped: Boolean(document.querySelector('.sel-page canvas')),
    }
  })
  const desktop = await measure()
  assert.ok(desktop.wrapped, 'The layout check needs the canvas wrapping the paper')
  assert.ok(Math.abs(desktop.centreOffset) <= MAX_CENTRE_OFFSET_PX, `The paper must sit centred on the page; its centre is ${desktop.centreOffset.toFixed(1)} px off`)
  const viewport = page.viewport()
  await page.setViewport({ ...viewport, ...PHONE })
  try {
    await page.waitForFunction(() => document.querySelector('.sel-page').clientWidth < 400)
    const phone = await measure()
    assert.ok(phone.overflow <= 0, `The paper must fit a ${PHONE.width} px phone; the page scrolls ${phone.overflow} px sideways`)
    await page.setViewport({ ...viewport, ...PHONE_SIDEWAYS })
    await page.waitForFunction((height) => document.querySelector('.sel-page').clientHeight <= height, {}, PHONE_SIDEWAYS.height)
    const sideways = await measure()
    assert.ok(sideways.taller, `The paper must be taller than the sideways phone for the top-edge check to mean anything; it is ${sideways.paperHeight} px on a ${PHONE_SIDEWAYS.height} px screen`)
    assert.ok(sideways.aboveTop <= 0, `A paper taller than the screen must start at the top, where it can be scrolled to; ${sideways.aboveTop.toFixed(1)} px sit above it`)
    return { desktopCentreOffset: Number(desktop.centreOffset.toFixed(1)), phoneOverflow: phone.overflow, sidewaysAboveTop: Number(sideways.aboveTop.toFixed(1)), sidewaysPaperHeight: sideways.paperHeight }
  } finally {
    await page.setViewport(viewport)
  }
}

/** Selects the whole document and requires the bead to change pixels on every line of the prose. */
export async function checkSelectionCoversEveryLine(page) {
  const lines = await page.evaluate(() => {
    const prose = document.querySelector('.sel-prose')
    const out = []
    const walker = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      range.selectNodeContents(node)
      for (const r of range.getClientRects()) {
        if (r.width > 8 && r.height > 8) out.push({ x: Math.ceil(r.left + 2), y: Math.ceil(r.top + 2), width: Math.floor(r.width - 4), height: Math.floor(r.height - 4) })
      }
    }
    return out
  })
  assert.ok(lines.length > 8, `The prose must run past 8 lines for this check to mean anything; it has ${lines.length}`)
  await clearSelection(page, 'Selection cleared before the select-all check')
  const grab = (clip) => page.screenshot({ clip, encoding: 'base64', captureBeyondViewport: false })
  const unselected = []
  for (const clip of lines) unselected.push(await grab(clip))

  await waitForGpuFrameAfter(
    page, 'selection', 'Selection bead over a select-all',
    () => page.evaluate(() => window.getSelection()?.selectAllChildren(document.body)),
    () => (window.getSelection()?.toString().length ?? 0) > 400,
  )
  await assertZeroIdle(page, 'Selection bead over a select-all', 'selection')
  const copies = await page.evaluate(() => {
    const opening = document.querySelector('.sel-prose p')?.textContent?.slice(0, 40) ?? ''
    return opening ? (window.getSelection()?.toString() ?? '').split(opening).length - 1 : -1
  })
  assert.equal(copies, 1, `Select-all must hold the prose once; it holds the first paragraph ${copies} times`)
  const selected = []
  for (const clip of lines) selected.push(await grab(clip))
  const pageOnly = await grabWithoutCanvas(page, lines)
  await clearSelection(page, 'Selection cleared after the select-all check')

  const highlightShares = await changedShares(page, unselected.map((a, i) => [a, pageOnly[i]]))
  const highlighted = highlightShares.flatMap((share, line) => (share > MAX_UNCOVERED_SHARE ? [line + 1] : []))
  assert.deepEqual(highlighted, [], `The glass must replace the page's highlight, so the changed pixels are the glass; with the canvas hidden, lines ${highlighted.join(', ')} still show a highlight`)
  const shares = await changedShares(page, unselected.map((a, i) => [a, selected[i]]))
  const rounded = shares.map((share) => Number(share.toFixed(3)))
  const uncovered = rounded.flatMap((share, line) => (share < MIN_COVERED_SHARE ? [line + 1] : []))
  assert.deepEqual(uncovered, [], `Every selected line must sit under the bead; lines ${uncovered.join(', ')} changed under ${MIN_COVERED_SHARE * 100}% of their pixels (${JSON.stringify(rounded)})`)
  return { lines: lines.length, minShare: Math.min(...rounded) }
}

/** Runs the select-all check on a narrow page tall enough to show it whole, where the prose wraps to more lines than on the desktop and fills slots the desktop never reaches. */
export async function checkSelectionCoversEveryLineWhenNarrow(page, desktopLines) {
  const viewport = page.viewport()
  await page.setViewport({ ...viewport, width: PHONE.width, height: 1600 })
  try {
    await page.waitForFunction(() => document.querySelector('.sel-page').clientWidth < 400)
    const result = await checkSelectionCoversEveryLine(page)
    assert.ok(result.lines > desktopLines, `The narrow page must wrap the prose past the desktop's ${desktopLines} lines; it has ${result.lines}`)
    return result
  } finally {
    await page.setViewport(viewport)
  }
}
