// Selection-copy probe — the /gpu lifting copy's selection against Chrome's
// native selection of the same characters.
//
// The law: a copy that HTML-in-canvas draws shows the live content's
// selection as Chrome paints it (surfaceSelectionCopy.ts). For each font,
// colour and sub-pixel start phase, this page selects characters natively and
// screenshots them, then clears the selection, mirrors it onto a clone placed
// over the hidden original, and screenshots again. Any differing pixel fails,
// except a delta of up to SELECTION_EDGE_LEVELS on a selected line's first and
// last device column, taken from the native selection's Range boxes as
// gate:handoff-fidelity takes them (selectionEdge.ts, decisions.md #98), and
// a pixel where the copy shows exactly what Chrome paints on the live block
// under a style-less Custom Highlight over the same range, while native shows
// exactly the unselected block (decisions.md #120). The copy paints its font
// box with a highlight, and Chrome clips glyph ink in a text fragment a
// highlight touches (platform.md #50). On 2026-12-11 that clip alone failed
// five monospace cases on m2, by 1 px at 4 levels at DPR 1 and 2 px at 16
// levels at DPR 2; a case that accepts more fails. SELECTION_COPY_FAULT=copy-clip
// clips the copy to its box, which mono-from-line-2 must catch, and
// no-highlight-clip turns the exception off.
//
// The faults it catches, measured 2026-12-07 in Chrome on an Apple M2:
// zero-size inline-blocks used to measure the line box add a line-break
// opportunity, which drew Georgia's third-line strips over its second line
// (1,732 px at DPR 1); and a line-end column one shaped space wide, not the
// font's space advance, missed every 600-weight system-ui case by 23 to 45 px.
// Measured 2026-12-09 on an Apple M2 Pro: rounding each edge from the block's
// own origin fails 12 of the 18 inset, edge and layer cases by up to 76
// levels; from the nearest positioned ancestor, 5 of the 6 layer cases; from
// the page, all 12 cases that move the fixture by a sub-pixel, by up to
// 4,543 px.
//
// Limits: it compares page paint, not the canvas capture, which
// gate:handoff-fidelity covers on its own fixture. A clone placed by its rect
// stands in for the lifting copy that surfaceDomHold installs.
// It also selects text in fields, each with its own allowance (fieldCases.mjs).
// SELECTION_COPY_ONLY=<regular expression> picks cases by "<name> dpr<n>".

import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { handoffFixturePlugin } from '../handoff-fidelity/fixturePlugin.mjs'
import { SELECTION_EDGE_LEVELS, selectionEdgeMask } from '../handoff-fidelity/selectionEdge.ts'
import { compare, highlightClipTooWide, pixelDelta } from './compare.mjs'
import { FIELD_CASES, FIELD_RESIDUAL_ALLOWED, leftUndrawn } from './fieldCases.mjs'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const MODULE = '/@fs' + path.join(ROOT, 'packages/react/src/gpu/surfaceSelectionCopy.ts')
const FONTS = {
  fixture: {},
  georgia: { font: '15px Georgia', color: '#111' },
  mono: { font: '13px/1.5 monospace', color: '#222' },
  system: { font: '600 16px/1.4 system-ui', color: '#333' },
  inverse: { font: '14px/22px Helvetica', color: '#fff', background: '#1e1e1e' },
  dark: { css: 'color-scheme: dark; color: white; background-color: #3b3b3b', start: 0 },
  partial: { css: 'color-scheme: dark; color: white; background-color: #3b3b3b', start: 4, exact: true },
  opaque: { css: 'color: white; background-color: #3b3b3b', selection: 'rgb(63, 99, 139)', start: 4, exact: true },
  custom: { selection: 'rgb(255, 213, 74)' },
}
const PHASES = [0, 0.25, 0.5, 0.75]
const BLOCK_PHASES = [[0.25, 0.75]]
// Blocks at a sub-pixel offset from the fixture's Surface, which has
// `will-change: transform`: an inset paragraph, the same inside a positioned
// box, and a flex item whose text ends at its own edge, so its line-end
// column falls past the border box.
const INSETS = [0.25, 0.5, 0.75]
const insetBlock = (inset) => `<div data-from data-to style="margin-left:${inset}px">{text}</div>`
const insetLayer = (inset) => `<div style="position:relative;margin-left:${inset}px"><div data-from data-to>{text}</div></div>`
const lineAtBlockEdge = (inset) => `<div style="display:flex;justify-content:space-between;padding-right:${inset}px;font-weight:700;font-size:13px"><span data-from>Flight MN-204</span><span>On time</span></div><div data-to>Seat 14A</div>`
const CASES = [
  ...Object.entries(FONTS).flatMap(([font, spec]) => PHASES.map((indent) => ({ name: `${font}-${indent}`, spec: { ...spec, indent, left: 1, top: 1 } }))),
  ...Object.entries(FONTS).flatMap(([font, spec]) => BLOCK_PHASES.map(([x, y]) => ({ name: `${font}-at-${x}-${y}`, spec: { ...spec, indent: 0, left: 1 + x, top: 1 + y } }))),
  ...INSETS.flatMap((inset) => [
    { name: `inset-${inset}`, spec: { html: insetBlock(inset), indent: 0, left: 1, top: 1 } },
    { name: `edge-${inset}`, spec: { html: lineAtBlockEdge(inset), indent: 0, left: 1, top: 1 } },
    { name: `layer-${inset}`, spec: { html: insetLayer(inset), indent: 0, left: 1, top: 1 } },
  ]),
  { name: 'bidi', spec: { html: '<div data-from data-to>Flight MN-204 to תל אביב leaves from gate B14 at noon, then שער ראשי and the lounge</div>', indent: 0, left: 1, top: 1 } },
  { name: 'blank-line', spec: { html: '<div data-from data-to style="white-space:pre-wrap">First line of the note\n\nThird line after a blank one</div>', indent: 0, left: 1, top: 1 } },
  // Selected from line 2, so no highlight touches line 1: its leading 'W' draws
  // ink left of the block, which the copy must keep (decisions.md #120).
  { name: 'mono-from-line-2', spec: { ...FONTS.mono, indent: 0, left: 1, top: 1, start: 50, belowFirstLine: true } },
  { name: 'padding-clip', spec: { css: 'border: 6px solid rgba(15, 23, 42, 0.35); background-color: #dbeafe; background-clip: padding-box', indent: 0, left: 1, top: 1 } },
]
const ONLY = process.env.SELECTION_COPY_ONLY ? new RegExp(process.env.SELECTION_COPY_ONLY) : null
const FAULTS = ['no-highlight-clip', 'copy-clip']
const FAULT = process.env.SELECTION_COPY_FAULT
if (FAULT && !FAULTS.includes(FAULT)) throw new Error(`selection-copy: unknown SELECTION_COPY_FAULT ${FAULT}; known: ${FAULTS.join(', ')}`)

const server = await createServer({ root: path.join(ROOT, 'apps', 'lab'), logLevel: 'warn', server: { port: 0 }, plugins: [handoffFixturePlugin] })
await server.listen()
const base = server.resolvedUrls?.local[0]
if (!base) throw new Error('selection-copy: vite gave no local URL')

const settle = (page, frames) => page.evaluate((count) => new Promise((resolve) => {
  let left = count
  const step = () => (--left ? requestAnimationFrame(step) : resolve())
  requestAnimationFrame(step)
}), frames)

async function pixels(page, clip) {
  const shot = await page.screenshot({ clip, captureBeyondViewport: false, encoding: 'base64' })
  return page.evaluate(async (b64) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + b64
    await img.decode()
    const canvas = new OffscreenCanvas(img.width, img.height)
    const context = canvas.getContext('2d')
    context.drawImage(img, 0, 0)
    return { width: img.width, data: [...context.getImageData(0, 0, img.width, img.height).data] }
  }, shot)
}

async function runField(page, spec, dpr) {
  const cdp = await page.createCDPSession()
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const clip = await page.evaluate((field) => {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync('.fx-field { outline: none; display: block; margin: 0 }' + (field.sheet ?? ''))
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    const wrap = document.createElement('div')
    wrap.style.cssText = `position: absolute; left: ${20 + field.px}px; top: ${20 + field.py}px; padding: 0; z-index: 10`
    const el = document.createElement(field.tag)
    if (field.type) el.type = field.type
    el.className = 'fx-field'
    el.style.cssText = field.style
    el.value = field.value
    if (field.span) {
      const before = document.createElement('p')
      before.textContent = 'Flight MN-204'
      const after = document.createElement('p')
      after.textContent = 'Seat 14A'
      for (const line of [before, after]) line.style.cssText = 'margin: 6px 0; font: 15px/1.4 system-ui; color: #111'
      wrap.append(before, el, after)
      document.body.append(wrap)
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      getSelection().setBaseAndExtent(before.firstChild, 4, after.firstChild, 8)
    } else {
      wrap.append(el)
      document.body.append(wrap)
      el.focus()
      el.setSelectionRange(field.from, field.to)
    }
    window.__fx = { wrap, el }
    const box = wrap.getBoundingClientRect()
    const style = getComputedStyle(el)
    const rect = el.getBoundingClientRect()
    const inset = (side) => parseFloat(style[`border${side}Width`]) + parseFloat(style[`padding${side}`])
    window.__fx.content = { left: rect.left + inset('Left'), top: rect.top + inset('Top'), right: rect.right - inset('Right'), bottom: rect.bottom - inset('Bottom') }
    return { x: Math.floor(box.left) - 4, y: Math.floor(box.top) - 4, width: Math.ceil(box.width) + 8, height: Math.ceil(box.height) + 8 }
  }, spec)
  await settle(page, 5)
  const native = await pixels(page, clip)
  const run = await page.evaluate(async (url) => {
    const { mirrorSelectionOnCopy } = await import(url)
    const { wrap, el } = window.__fx
    const copy = wrap.cloneNode(true)
    const copyField = copy.querySelector('.fx-field')
    copyField.value = el.value
    wrap.after(copy)
    copyField.scrollLeft = el.scrollLeft
    copyField.scrollTop = el.scrollTop
    const before = copyField.style.cssText
    const selectionType = getSelection().type
    const start = performance.now()
    mirrorSelectionOnCopy(wrap, copy)
    const elapsed = performance.now() - start
    window.__fx.restore = () => { copyField.style.cssText = before }
    wrap.style.visibility = 'hidden'
    return { elapsed, selectionType, layers: copyField.style.backgroundImage.split('url(').length - 1, scroll: [el.scrollLeft, el.scrollTop] }
  }, MODULE)
  await settle(page, 5)
  const mirrored = await pixels(page, clip)
  await page.evaluate(() => window.__fx.restore())
  await settle(page, 5)
  const plain = await pixels(page, clip)
  const none = new Uint8Array(native.data.length / 4)
  const content = await page.evaluate(() => window.__fx.content)
  const width = native.width
  const insideContent = (i) => { const x = (i % width) / dpr + clip.x; const y = Math.floor(i / width) / dpr + clip.y; return x >= content.left && x < content.right && y >= content.top && y < content.bottom }
  let inside = 0
  const residual = compare(native, mirrored, none)
  const loss = compare(native, plain, none)
  let over4 = 0
  for (let i = 0; i < native.data.length; i += 4) {
    const delta = pixelDelta(native, mirrored, i)
    if (delta > SELECTION_EDGE_LEVELS) over4++
    if (delta && insideContent(i / 4)) inside++
  }
  return { ...residual, over4, inside, loss: loss.count, mirrorMs: run.elapsed, selectionType: run.selectionType, layers: run.layers, scroll: run.scroll, dpr }
}
const results = []
const fieldResults = []
try {
  for (const dpr of [1, 2]) {
    const browser = await launchChrome({ executablePath: requireChrome(), headless: true, defaultViewport: null, args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', `--force-device-scale-factor=${dpr}`, '--window-size=800,600', '--hide-scrollbars'] })
    try {
      for (const { name, spec } of FIELD_CASES) {
        if (ONLY && !ONLY.test(`${name} dpr${dpr}`)) continue
        const page = await browser.newPage()
        await page.goto(new URL('/__handoff-fidelity.html?entry=gpu&left=1&top=1', base).href, { waitUntil: 'load' })
        await page.waitForFunction(() => document.getElementById('note'), { timeout: 60000 })
        await settle(page, 30)
        const field = await runField(page, spec, dpr)
        const key = `${name} dpr${dpr}`
        const fails = leftUndrawn(name) ? field.layers > 0 || field.count !== field.loss : field.over4 > (FIELD_RESIDUAL_ALLOWED[key] ?? 0)
        fieldResults.push({ name, ...field, fails })
        console.log(`${fails ? 'FAIL' : 'ok  '} field ${name} dpr${dpr}: residual ${field.count} px (max delta ${field.max}, ${field.over4} over ${SELECTION_EDGE_LEVELS} levels, ${field.inside} inside the content box)${field.count ? ` at ${JSON.stringify(field.at)}` : ''}; without the mirror ${field.loss} px; ${field.layers} layers; selection ${field.selectionType}; scroll ${field.scroll}; mirror ${field.mirrorMs.toFixed(2)} ms`)
        await page.close()
      }
      for (const { name, spec } of CASES) {
        if (ONLY && !ONLY.test(`${name} dpr${dpr}`)) continue
        const page = await browser.newPage()
        await page.goto(new URL(`/__handoff-fidelity.html?entry=gpu&left=${spec.left}&top=${spec.top}`, base).href, { waitUntil: 'load' })
        await page.waitForFunction(() => document.getElementById('note'), { timeout: 60000 })
        await settle(page, 30)
        const measured = await page.evaluate((style) => {
          const note = document.getElementById('note')
          note.style.textIndent = `${style.indent}px`
          if (style.font) note.style.font = style.font
          if (style.color) note.style.color = style.color
          if (style.background) note.style.backgroundColor = style.background
          if (style.css) note.style.cssText += style.css
          if (style.selection) {
            const sheet = new CSSStyleSheet()
            sheet.replaceSync(`#note::selection { background-color: ${style.selection}; }`)
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
          }
          if (style.html) note.innerHTML = style.html.replace('{text}', () => note.textContent)
          const box = note.getBoundingClientRect()
          const text = note.firstChild
          const from = note.querySelector('[data-from]')?.firstChild
          const to = note.querySelector('[data-to]')?.firstChild
          window.__select = () => {
            if (from && to) getSelection().setBaseAndExtent(from, 4, to, to.length)
            else getSelection().setBaseAndExtent(text, text.length - 12, text, style.start ?? 4)
          }
          window.__select()
          const selected = [...getSelection().getRangeAt(0).getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0)
            .map((rect) => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }))
          const firstChar = document.createRange()
          firstChar.setStart(text, 0)
          firstChar.setEnd(text, 1)
          if (style.belowFirstLine && !(selected[0]?.top > firstChar.getBoundingClientRect().bottom)) throw new Error('selection-copy: the selection starts on the first line')
          return { x: Math.floor(box.left) - 4, y: Math.floor(box.top) - 4, width: Math.ceil(box.width) + 8, height: Math.ceil(box.height) + 8, selected }
        }, spec)
        await settle(page, 5)
        const { selected, ...clip } = measured
        const native = await pixels(page, clip)
        await page.evaluate(() => {
          window.__range = getSelection().getRangeAt(0).cloneRange()
          getSelection().removeAllRanges()
        })
        await settle(page, 5)
        const unselected = await pixels(page, clip)
        await page.evaluate(() => CSS.highlights.set('selection-copy-probe', new Highlight(window.__range)))
        await settle(page, 5)
        const highlighted = await pixels(page, clip)
        await page.evaluate(() => {
          CSS.highlights.delete('selection-copy-probe')
          window.__select()
        })
        await settle(page, 5)
        const highlightClip = FAULT === 'no-highlight-clip' ? null : { unselected, highlighted }
        const edge = selectionEdgeMask(selected, { left: clip.x * dpr, top: clip.y * dpr, width: native.width, height: native.data.length / 4 / native.width }, dpr, dpr)
        const mirrorMs = await page.evaluate(async ({ url, fault }) => {
          const { mirrorSelectionOnCopy } = await import(url)
          const note = document.getElementById('note')
          const holder = note.offsetParent ?? document.body
          const outer = holder.getBoundingClientRect()
          const box = note.getBoundingClientRect()
          const copy = note.cloneNode(true)
          copy.style.position = 'absolute'
          copy.style.margin = '0'
          copy.style.left = `${box.left - outer.left - holder.clientLeft}px`
          copy.style.top = `${box.top - outer.top - holder.clientTop}px`
          copy.style.width = getComputedStyle(note).width
          copy.style.boxSizing = getComputedStyle(note).boxSizing
          note.after(copy)
          if (fault === 'copy-clip') copy.style.overflow = 'hidden'
          const start = performance.now()
          mirrorSelectionOnCopy(note, copy)
          const elapsed = performance.now() - start
          getSelection().removeAllRanges()
          note.style.visibility = 'hidden'
          return elapsed
        }, { url: MODULE, fault: FAULT })
        await settle(page, 5)
        const mirrored = await pixels(page, clip)
        const diff = compare(native, mirrored, edge, highlightClip)
        const clipTooWide = highlightClipTooWide(diff, dpr)
        const edgeMismatch = spec.exact && (diff.excepted > 0 || diff.clipped > 0)
        const fails = diff.count > 0 || clipTooWide || Boolean(edgeMismatch)
        results.push({ name, dpr, ...diff, fails, mirrorMs })
        console.log(`${fails ? 'FAIL' : 'ok  '} ${name} dpr${dpr}: ${diff.count} px differ (max channel delta ${diff.max})${diff.count ? ` at ${JSON.stringify(diff.at)}` : ''}; ${diff.excepted} selection edge px and ${diff.clipped} highlight clip px excepted${clipTooWide ? ` (over the bound: max delta ${diff.clippedMax})` : ''}; mirror ${mirrorMs.toFixed(2)} ms`)
        await page.close()
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}

const failing = results.filter((result) => result.fails)
const times = results.map((result) => result.mirrorMs).sort((a, b) => a - b)
console.log(`[selection-copy] ${results.length} cases, ${failing.length} failing; mirror median ${times[times.length >> 1]?.toFixed(2)} ms, max ${times.at(-1)?.toFixed(2)} ms`)
const fieldTimes = fieldResults.map((result) => result.mirrorMs).sort((a, b) => a - b)
const failingFields = fieldResults.filter((result) => result.fails)
if (fieldResults.length) console.log(`[selection-copy] ${fieldResults.length} field cases, ${failingFields.length} failing; mirror median ${fieldTimes[fieldTimes.length >> 1]?.toFixed(2)} ms, max ${fieldTimes.at(-1)?.toFixed(2)} ms`)
if (results.length + fieldResults.length === 0) throw new Error('selection-copy: no case ran')
process.exitCode = failing.length + failingFields.length ? 1 : 0
