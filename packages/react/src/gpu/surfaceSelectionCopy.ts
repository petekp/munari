// Lifting selection — the document selection drawn on the /gpu lifting copy.
//
// The law: while the lifting copy stands in for the live content, it shows
// the selection the live content has, as Chrome paints it (decisions.md #96).
// A document holds one selection, anchored to the live nodes, and cloneNode
// copies none of it, so the copy draws it in three parts:
//
// - A CSS Custom Highlight over the same ranges paints the text's font box:
//   the text, the translucent selection colour over it, the text again.
// - Chrome's selection covers the line box, not the font box. The strips
//   above and below each line's font box are background layers of the
//   line's block, under its text. Two empty inline spans aligned to the
//   line's top and bottom measure the line box. They must not be atomic: a
//   zero-size inline-block adds a line-break opportunity, which drew
//   Georgia's third-line strips over its second line, 1,732 px off native at
//   DPR 1 (2026-12-07).
// - A line the selection continues past ends in a column as wide as the
//   font's space advance, which a tab measures. A shaped space is 0.33 px
//   narrower in 600-weight system-ui and missed 17 of 148 line ends by a
//   device pixel. Chrome rounds the advance down to 1/64 device px and a
//   laid-out box up, which drew Georgia's second line end a device pixel out
//   at DPR 1.5 (2026-12-25), so one tab measures 64 advances. The column's
//   part inside the block is a background layer too; the part past the
//   block's border box, where a background is clipped, is a box in an overlay
//   after the copy.
//
// Chrome's selection matches edges rounded to device pixels from the origin
// of the nearest box with `will-change: transform`, or of the page when there
// is none. Rounding from the block's own origin drew the flight card's "On
// time" line-end column one device pixel past native at DPR 1, 20 px at 76
// levels (2026-12-09). A copy is painted from the origin of the canvas child
// that holds it, which stands in for the page. Under an ancestor translated by
// 0.25 px, rounding from the page drew the copy's line boxes one device pixel
// off native, 15 px at DPR 1 and 84 px at DPR 2 at 76 levels (2026-12-10).
// Each layer is an SVG, because a linear-gradient dithers 178 against 179.
// Chrome paints no SVG background under half a CSS px on a side, which left
// out every one-device-pixel strip and column above DPR 2, so each SVG is
// larger than its box and fills only the box's share (2026-12-25).
// probe:selection-copy compares the result with native selection.
//
// A copy draws the selection only where its source shows the browser's own
// paint (`DomTextureSource.drawsBrowserPaint`). A rasterizing source draws the
// selection in its own capture (decisions.md #91), so layers here would draw
// the line box twice. surfaceFieldSelection draws a focused text field's selection.
//
// Ownership: surfaceDomHold installs and removes the copy; this module maps
// the ranges onto it, measures and draws the line boxes, and owns each
// document's registered highlight and its style. A range whose copy has left
// the document paints nothing, and the next copy prunes it, along with the
// ranges an earlier selection left in a copy that was updated in place.

import { createSelectionColorReader, roundDevicePx } from '@munari/core'
import { drawFieldSelection } from './surfaceFieldSelection'

const PREFIX_NAME = 'munari-before-selection'
const HIGHLIGHT_NAME = 'munari-lifting-selection'

// `getComputedStyle(el, '::selection')` reads transparent for the
// browser's default selection, so the default needs the system colour.
const HIGHLIGHT_STYLE = `::highlight(${PREFIX_NAME}) {
  color: transparent;
  text-shadow: 0 0 var(--munari-prefix-color);
}
::highlight(${HIGHLIGHT_NAME}) {
  background-color: var(--munari-selection-background, Highlight);
  color: var(--munari-selection-color);
}`

export type SelectionColors = ReturnType<typeof createSelectionColorReader>

const highlightOf = new WeakMap<Document, { selection: Highlight; prefix: Highlight }>()

function ensureHighlight(doc: Document) {
  const view = doc.defaultView
  const highlights = view?.CSS?.highlights
  if (!view || !highlights) return null
  let highlight = highlightOf.get(doc)
  if (!highlight) {
    highlight = { selection: new Highlight(), prefix: new Highlight() }
    highlight.prefix.priority = -1
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(HIGHLIGHT_STYLE)
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
    highlightOf.set(doc, highlight)
  }
  if (highlights.get(PREFIX_NAME) !== highlight.prefix) highlights.set(PREFIX_NAME, highlight.prefix)
  if (highlights.get(HIGHLIGHT_NAME) !== highlight.selection) highlights.set(HIGHLIGHT_NAME, highlight.selection)
  return highlight
}

function pathFrom(root: Node, node: Node): number[] | null {
  const path: number[] = []
  for (let at: Node = node; at !== root; ) {
    const parent = at.parentNode
    if (!parent) return null
    path.push(Array.prototype.indexOf.call(parent.childNodes, at))
    at = parent
  }
  return path.reverse()
}

function follow(root: Node, path: readonly number[]): Node | null {
  let at: Node = root
  for (const index of path) {
    const next = at.childNodes[index]
    if (!next) return null
    at = next
  }
  return at
}

export function mapNode(live: Node, copy: Node, node: Node): Node | null {
  const path = pathFrom(live, node)
  const mapped = path ? follow(copy, path) : null
  return mapped && mapped.nodeType === node.nodeType ? mapped : null
}

function mapRange(live: HTMLElement, copy: HTMLElement, range: Range): Range | null {
  const startsInside = live.contains(range.startContainer)
  const endsInside = live.contains(range.endContainer)
  const start = mapNode(live, copy, startsInside ? range.startContainer : live)
  const end = mapNode(live, copy, endsInside ? range.endContainer : live)
  if (!start || !end) return null
  const mapped = copy.ownerDocument.createRange()
  mapped.setStart(start, startsInside ? range.startOffset : 0)
  mapped.setEnd(end, endsInside ? range.endOffset : copy.childNodes.length)
  return mapped
}

function copySelectionColors(live: HTMLElement, copy: HTMLElement, range: Range, colors: SelectionColors): void {
  const walker = live.ownerDocument.createTreeWalker(live, NodeFilter.SHOW_ELEMENT)
  for (let node: Node | null = walker.currentNode; node; node = walker.nextNode()) {
    if (!(node instanceof Element) || !range.intersectsNode(node)) continue
    const target = mapNode(live, copy, node)
    if (!(target instanceof HTMLElement || target instanceof SVGElement)) continue
    const { background, text } = colors(node)
    target.style.setProperty('--munari-selection-background', background)
    target.style.setProperty('--munari-selection-color', text)
  }
}

// ── line boxes ───────────────────────────────────────────────────────────

export interface Fragment {
  readonly text: Text
  readonly first: number
  readonly rect: DOMRect
  readonly block: HTMLElement
  readonly endsRange: boolean
}

export interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly color: string
}

function blockOf(node: Node, view: Window): HTMLElement | null {
  let el = node.parentElement
  while (el && /^(inline|contents)$/.test(view.getComputedStyle(el).display)) el = el.parentElement
  return el
}

function charTop(text: Text, offset: number): number {
  const range = text.ownerDocument.createRange()
  range.setStart(text, offset)
  range.setEnd(text, offset + 1)
  return range.getBoundingClientRect().top
}

/** The first offset in [start, end) whose character sits on the line at `top`. */
function firstOffsetOn(text: Text, start: number, end: number, top: number): number {
  let low = start
  let high = end - 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (charTop(text, middle) < top - 0.5) low = middle + 1
    else high = middle
  }
  return low
}

export function fragmentsOf(range: Range, view: Window): Fragment[] {
  const root = range.commonAncestorContainer
  const walker = root.ownerDocument?.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const out: Fragment[] = []
  for (let node = root instanceof Text ? root : walker?.nextNode(); node; node = walker?.nextNode()) {
    if (!(node instanceof Text) || !range.intersectsNode(node)) continue
    const start = node === range.startContainer ? range.startOffset : 0
    const end = node === range.endContainer ? range.endOffset : node.length
    const block = start < end ? blockOf(node, view) : null
    if (!block) continue
    const part = node.ownerDocument.createRange()
    part.setStart(node, start)
    part.setEnd(node, end)
    for (const rect of part.getClientRects()) {
      // A selected blank line has only a zero-width rect, and Chrome paints its line break.
      const startsLine = rect.top !== out.at(-1)?.rect.top
      if (rect.width > 0 || startsLine) out.push({ text: node, first: firstOffsetOn(node, start, end, rect.top), rect, block, endsRange: false })
    }
  }
  const last = out.at(-1)
  if (last) out[out.length - 1] = { ...last, endsRange: true }
  return out
}

/** Top-level items of a CSS list value, such as a background-image stack. */
function splitList(value: string): string[] {
  const out: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < value.length; i++) {
    const c = value[i]
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '(') depth++
    else if (c === ')') depth--
    else if (c === ',' && depth === 0) {
      out.push(value.slice(start, i).trim())
      start = i + 1
    }
  }
  out.push(value.slice(start).trim())
  return out
}

const share = (box: Box, spare: number) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" preserveAspectRatio="none" viewBox="0 0 1 1"><rect width="${box.w / (box.w + spare)}" height="${box.h / (box.h + spare)}" fill="${box.color}" shape-rendering="crispEdges"/></svg>`)}")`

const LAYER_VALUES = {
  'background-image': share,
  'background-size': (box: Box, spare: number) => `${box.w + spare}px ${box.h + spare}px`,
  'background-position': (box: Box) => `${box.x}px ${box.y}px`,
  'background-repeat': () => 'no-repeat',
  'background-origin': () => 'border-box',
  'background-clip': () => 'border-box',
  'background-attachment': () => 'scroll',
  'background-blend-mode': () => 'normal',
} satisfies Record<string, (box: Box, spare: number) => string>

/** Puts `boxes` on top of the block's own background layers, each list cycled to its layer count. */
export function prependLayers(block: HTMLElement, boxes: readonly Box[], view: Window): void {
  const style = view.getComputedStyle(block)
  const ratio = view.devicePixelRatio || 1
  // At least one CSS px, in whole device px so the box's edges stay on them.
  const spare = Math.ceil(ratio) / ratio
  // A block with no image keeps one `none` layer, so its colour still paints with its own clip and origin.
  const images = splitList(style.backgroundImage)
  for (const [property, value] of Object.entries(LAYER_VALUES)) {
    const theirs = splitList(style.getPropertyValue(property))
    const kept = images.map((_, i) => theirs[i % theirs.length])
    block.style.setProperty(property, [...boxes.map((box) => value(box, spare)), ...kept].join(', '))
  }
}

export function roundingOrigin(block: HTMLElement, view: Window): DOMRect {
  for (let el: Element | null = block; el; el = el.parentElement) {
    if (el.parentElement?.tagName === 'CANVAS' || /transform/.test(view.getComputedStyle(el).willChange)) return el.getBoundingClientRect()
  }
  return new DOMRect()
}

/** Each fragment's line-box top and bottom and its font's space advance. */
export function measureLines(fragments: readonly Fragment[], doc: Document): (readonly [number, number, number])[] {
  const marker = (align: string) => {
    const el = doc.createElement('span')
    el.style.cssText = `font-size:0;line-height:0;vertical-align:${align}`
    return el
  }
  const ratio = doc.defaultView?.devicePixelRatio || 1
  // 64 advances in device px are one advance in 64ths of a device px. The
  // 128th absorbs the box's float32 error.
  const advance = (box: DOMRect) => Math.floor(box.width * ratio + 1 / 128) / 64 / ratio
  const undo: (() => void)[] = []
  const probes = [...fragments].reverse().map((fragment) => {
    // After a line's first character, so the markers stay on its line at a
    // soft wrap; before it when it is a line break, which ends its line.
    const breaksLine = fragment.text.data[fragment.first] === '\n'
    const tail = fragment.text.splitText(fragment.first + (breaksLine ? 0 : 1))
    const top = marker('top')
    const bottom = marker('bottom')
    const space = doc.createElement('span')
    space.style.cssText = 'position:absolute;white-space:pre;text-indent:0;tab-size:64'
    space.textContent = '\t'
    tail.before(top, bottom)
    ;(fragment.text.parentElement ?? fragment.block).append(space)
    undo.push(() => {
      top.remove()
      bottom.remove()
      space.remove()
      fragment.text.appendData(tail.data)
      tail.remove()
    })
    return { top, bottom, space }
  }).reverse()
  const lines = probes.map(({ top, bottom, space }) => [top.getBoundingClientRect().top, bottom.getBoundingClientRect().bottom, advance(space.getBoundingClientRect())] as const)
  for (const step of undo.reverse()) step()
  return lines
}

function drawLineBoxes(copy: HTMLElement, ranges: readonly Range[], colors: SelectionColors): void {
  const doc = copy.ownerDocument
  const view = doc.defaultView
  if (!view) return
  const fragments = ranges.flatMap((range) => fragmentsOf(range, view))
  if (fragments.length === 0) return
  const lines = measureLines(fragments, doc)
  // A zero-size box at its static position is the overlay's origin, so the
  // copy's own containing blocks stay as they are.
  const overlay = doc.createElement('div')
  overlay.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none'
  copy.after(overlay)
  const origin = overlay.getBoundingClientRect()

  const dpr = view.devicePixelRatio || 1
  const snap = (v: number) => roundDevicePx(v * dpr) / dpr
  const under = new Map<HTMLElement, Box[]>()
  fragments.forEach((fragment, i) => {
    const [lineTop, lineBottom, space] = lines[i] ?? [0, 0, 0]
    const next = fragments[i + 1]
    const continues = !fragment.endsRange && next !== undefined && (next.block !== fragment.block || lines[i + 1]?.[0] !== lineTop)
    const frame = fragment.block.getBoundingClientRect()
    const layer = roundingOrigin(fragment.block, view)
    const rx = (v: number) => layer.left + snap(v - layer.left) - frame.left
    const ry = (v: number) => layer.top + snap(v - layer.top) - frame.top
    const { background: color } = colors(fragment.text.parentElement ?? fragment.block)
    const [left, right, top, bottom] = [rx(fragment.rect.left), rx(fragment.rect.right), ry(lineTop), ry(lineBottom)]
    const fontTop = ry(fragment.rect.top)
    const fontBottom = ry(fragment.rect.bottom)
    const boxes = under.get(fragment.block) ?? []
    boxes.push({ x: left, y: top, w: right - left, h: fontTop - top, color }, { x: left, y: fontBottom, w: right - left, h: bottom - fontBottom, color })
    if (continues) {
      const end = rx(fragment.rect.right + space)
      const edge = rx(frame.right)
      boxes.push({ x: right, y: top, w: Math.min(end, edge) - right, h: bottom - top, color })
      if (end > edge) {
        const box = doc.createElement('div')
        const x = Math.max(right, edge)
        box.style.cssText = `position:absolute;left:${frame.left + x - origin.left}px;top:${frame.top + top - origin.top}px;width:${end - x}px;height:${bottom - top}px;background:${color}`
        overlay.append(box)
      }
    }
    under.set(fragment.block, boxes)
  })
  for (const [block, boxes] of under) prependLayers(block, boxes.filter((box) => box.w > 0 && box.h > 0), view)
  if (!overlay.firstChild) overlay.remove()
}

/**
 * Draws the part of the document selection inside `live` on `copy`, a
 * structural clone of it that a source showing the browser's own paint draws.
 */
export function mirrorSelectionOnCopy(live: HTMLElement, copy: HTMLElement): void {
  const doc = live.ownerDocument
  const selection = doc.getSelection()
  const highlight = highlightOf.get(doc)
  if (highlight) {
    for (const layer of [highlight.selection, highlight.prefix]) {
      for (const range of [...layer]) {
        if (!range.startContainer.isConnected || copy.contains(range.startContainer)) layer.delete(range)
      }
    }
  }
  if (!doc.defaultView) return
  const colors = createSelectionColorReader(doc.defaultView)
  drawFieldSelection(live, copy, colors)
  if (!selection || selection.isCollapsed) return
  const sources: Range[] = []
  for (let index = 0; index < selection.rangeCount; index++) {
    const range = selection.getRangeAt(index)
    if (range.intersectsNode(live)) sources.push(range)
  }
  const mapAll = () => sources.flatMap((range) => mapRange(live, copy, range) ?? [])
  // Measuring splits the copy's text nodes, which moves any range over them,
  // so the highlight maps its ranges after the copy is whole again.
  drawLineBoxes(copy, mapAll(), colors)
  const ranges = mapAll()
  if (ranges.length === 0) return
  for (const range of sources) copySelectionColors(live, copy, range, colors)
  const target = ensureHighlight(doc)
  if (!target) return
  for (const range of ranges) {
    target.selection.add(range)
    paintPrefix(range, target.prefix)
  }
}

// Blink paints native selection over the preceding glyph's overhang. For a
// Custom Highlight it paints glyphs last. A zero-offset shadow in a lower
// highlight draws that ink first without splitting the shaped text run.
function paintPrefix(range: Range, prefix: Highlight) {
  const { startContainer: text, startOffset } = range
  if (!(text instanceof Text) || startOffset === 0 || !text.parentElement) return
  const style = text.ownerDocument.defaultView?.getComputedStyle(text.parentElement)
  if (!style || style.textShadow !== 'none' || style.webkitTextFillColor !== style.color) return
  text.parentElement.style.setProperty('--munari-prefix-color', style.color)
  const before = range.cloneRange()
  before.setEnd(text, startOffset)
  before.setStart(text, 0)
  prefix.add(before)
}
