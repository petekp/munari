// Text selection — the selection the page paints under an element, read as boxes
// that a capture without one can draw.
//
// The law: a capture shows the highlight the page shows, so the colours come
// from the page too. Firefox's default highlight is opaque, and it draws the
// text on it in `HighlightText`. selectionBoxes.ts has each browser's boxes.
//
// The limits: selected images, what WebKit fills outside the block that holds a
// line, vertical text, text with a transform of its own inside the root, and
// document text under a turned root are not read. A `::selection` rule that sets
// a transparent background reads like no rule, so it gives the browser's colour.
//
// Ownership: this module reads. sourceSelection.ts decides when, and the
// engine's rasterizer draws.

import { measureTextLine, textStyleKey, withFieldText, withPrivateElement, type Box, type TextLine } from './fieldText'
import {
  NO_TEXT, besideOnLine, bottom, extentOf, filledBoxes, joined, linesOf, onDevicePixels, right, runsOf, seeThrough, shapeOf,
  type Line, type Run, type SelectionBox, type SelectionShape,
} from './selectionBoxes'
import { isTextField, isUpright, rootSpace, sharesTransform, type LocalBox, type TextField } from './textCaret'
import { isSelectable } from './userSelect'

export { holdPrivateRoot } from './fieldText'

export interface SelectedBlock {
  readonly element: HTMLElement
  /** The element's padding box in CSS px, whose corner `boxes` are measured from. */
  readonly width: number
  readonly height: number
  readonly boxes: readonly SelectionBox[]
}

/** Selected characters the page draws in another colour. */
export interface RecoloredText {
  readonly parent: Element
  /** Which of the parent's text nodes holds them. */
  readonly index: number
  readonly start: number
  readonly end: number
  readonly color: string
}

/** The selection a page shows inside a captured element. */
export interface ElementSelection {
  readonly blocks: readonly SelectedBlock[]
  readonly recolored: readonly RecoloredText[]
}

const TRANSPARENT = /^(|transparent|rgba\(0, 0, 0, 0\))$/

/** `read`, called once for each key. */
function remembered<K, V>(read: (key: K) => V): (key: K) => V {
  const known = new Map<K, V>()
  return (key) => {
    const before = known.get(key)
    if (before !== undefined) return before
    const value = read(key)
    known.set(key, value)
    return value
  }
}

/** The colours of the browser's own highlight. */
function systemColors(view: Window, colorScheme: string) {
  // Only an element resolves a system colour, and in the page's colour scheme.
  const probe = view.document.createElement('div')
  probe.style.cssText = `display:none;color-scheme:${colorScheme};background-color:Highlight;color:HighlightText`
  return withPrivateElement(probe, () => {
    const { backgroundColor, color } = view.getComputedStyle(probe)
    return { backgroundColor, color }
  })
}

function createSelectionStyles(view: Window, shape: SelectionShape) {
  // Each measurement costs a layout, so text that shares its styles shares one.
  const measured = new Map<string, TextLine>()
  const lineOf = (style: CSSStyleDeclaration) => {
    const key = textStyleKey(style)
    const line = measured.get(key) ?? measureTextLine(view.document, style)
    measured.set(key, line)
    return line
  }
  const systemOf = remembered((colorScheme: string) => systemColors(view, colorScheme))
  const styleOf = remembered((element: Element) => {
    const style = view.getComputedStyle(element)
    const selected = view.getComputedStyle(element, '::selection')
    const authored = !TRANSPARENT.test(selected.backgroundColor) && selected.backgroundColor !== style.backgroundColor
    const system = authored ? null : systemOf(style.colorScheme)
    const recolors = selected.color !== '' && selected.color !== style.color
    const systemText = system && /^rgb\(/.test(system.backgroundColor) ? system.color : null
    const line = lineOf(style)
    const background = system?.backgroundColor ?? selected.backgroundColor
    return { background: shape === 'filled' ? seeThrough(background) : background, text: recolors ? selected.color : systemText, line }
  })
  return { lineOf, styleOf }
}

type SelectionStyles = ReturnType<typeof createSelectionStyles>

const rectsOf = (node: Node, start: number, end: number) => {
  const range = node.ownerDocument?.createRange()
  range?.setStart(node, start)
  range?.setEnd(node, end)
  return range ? [...range.getClientRects()] : []
}

function blockOf(node: Node, view: Window): HTMLElement | null {
  let element = node.parentElement
  while (element && /^(inline|contents)$/.test(view.getComputedStyle(element).display)) element = element.parentElement
  return element
}

const REPLACED = /^(img|svg|canvas|video|iframe|object)$/

/** An element that lies in a line as one box. */
const isInlineBox = (element: Element, display: string) => display.startsWith('inline-') || (display === 'inline' && REPLACED.test(element.localName))

/** The margin box of `element`, which is what it takes up in its line. */
function inlineBox(element: Element, style: CSSStyleDeclaration, local: LocalBox): Run {
  const [top, end, base, left] = [style.marginTop, style.marginRight, style.marginBottom, style.marginLeft].map((margin) => Number.parseFloat(margin) || 0)
  const { x, y, width, height } = local(element.getBoundingClientRect())
  const box = { x: x - (left ?? 0), y: y - (top ?? 0), width: width + (left ?? 0) + (end ?? 0), height: height + (top ?? 0) + (base ?? 0) }
  return { box, color: null, line: NO_TEXT, hidesSpace: false, breaks: false }
}

/** Every text node, line break and other element in `root`. */
function* contentIn(root: Node): Generator<Text | Element> {
  if (root instanceof Text) yield root
  const walker = root.ownerDocument?.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let node = walker?.nextNode(); node; node = walker?.nextNode()) {
    if (node instanceof Text || node instanceof Element) yield node
  }
}

const KEEPS_SPACES = /^pre(-wrap)?$|break-spaces/

/** The border box less its borders. An input's clientWidth leaves out its padding in Chrome and Firefox. */
function paddingBox(frame: Box, style: CSSStyleDeclaration): Box {
  const [left, top, end, base] = ['left', 'top', 'right', 'bottom'].map((side) => Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) || 0)
  return { x: frame.x + (left ?? 0), y: frame.y + (top ?? 0), width: frame.width - (left ?? 0) - (end ?? 0), height: frame.height - (top ?? 0) - (base ?? 0) }
}

/** `boxes` from the corner of the padding box `around`, both as the browser paints them. */
function blockWith(element: HTMLElement, boxes: readonly SelectionBox[], around: Box, view: Window): SelectedBlock {
  const { x, y, width, height } = onDevicePixels(around, view.devicePixelRatio)
  const placed = boxes.map((box) => ({ box: onDevicePixels(box, view.devicePixelRatio), color: box.color }))
  return { element, width, height, boxes: placed.map(({ box, color }) => ({ ...box, x: box.x - x, y: box.y - y, color })) }
}

const isHorizontal = (style: CSSStyleDeclaration) => !/^(vertical|sideways)/.test(style.writingMode)

interface FieldRange {
  readonly field: TextField
  readonly start: number
  readonly end: number
  /** A document selection goes on past the field's value. */
  readonly goesOn: boolean
}

function readField({ field, start, end, goesOn }: FieldRange, view: Window & typeof globalThis, shape: SelectionShape, local: LocalBox, styles: SelectionStyles): SelectedBlock | null {
  const style = view.getComputedStyle(field)
  if (start >= end || !isHorizontal(style)) return null
  const frame = local(field.getBoundingClientRect(), field)
  const { background: color } = styles.styleOf(field)
  const around = paddingBox(frame, style)
  return withFieldText(field, style, frame, field.value, ({ text, shift, content, shown }) => {
    const node = text.firstChild
    if (!node) return null
    const line = styles.lineOf(view.getComputedStyle(text))
    const place = (rect: DOMRect) => ({ x: rect.left + shift[0], y: rect.top + shift[1], width: rect.width, height: rect.height })
    const lines = linesOf(runsOf(rectsOf(node, start, end), field.value[end - 1] === '\n', place, { color, line, keepsSpaces: true }))
    const last = lines.at(-1)
    if (last && goesOn) last.goesOn = true
    const drawn = filledBoxes(lines, {
      shape, edges: [content.x, right(content)], rtl: style.direction === 'rtl', lineExtent: ({ runs }) => joined(runs.map((run) => extentOf(shape, run))),
    })
    const boxes = drawn.flatMap((box) => {
      const [x, y] = [Math.max(box.x, shown.x), Math.max(box.y, shown.y)]
      const [width, height] = [Math.min(right(box), right(shown)) - x, Math.min(bottom(box), bottom(shown)) - y]
      return width > 0 && height > 0 ? [{ ...box, x, y, width, height }] : []
    })
    return blockWith(field, boxes, around, view)
  })
}

/** The extent of each line in `block`, with the text beside it that the selection leaves out. */
function lineExtents(block: HTMLElement, view: Window, shape: SelectionShape, local: LocalBox, styles: SelectionStyles) {
  const beside = block.childElementCount === 0 ? [] : [...contentIn(block)].flatMap((text) => {
    const parent = text.parentElement
    if (!parent) return []
    if (text instanceof Element) {
      const style = view.getComputedStyle(text)
      return isInlineBox(text, style.display) && blockOf(text, view) === block ? [inlineBox(text, style, local)] : []
    }
    if (!(text instanceof Text) || text.data.trim() === '' || blockOf(text, view) !== block) return []
    return rectsOf(text, 0, text.length).map((rect) => ({ box: local(rect), line: styles.styleOf(parent).line }))
  })
  return ({ runs }: Line) => {
    const all = beside.filter(({ box }) => runs.some((run) => besideOnLine(run.box, box)))
    return joined([...runs, ...all].map((run) => extentOf(shape, run)))
  }
}

/**
 * Whether `range` leaves `block` after `last`, the last content it selects
 * there. A range that ends right before the next block's text has left it too:
 * that is what a triple click selects.
 */
function leavesAfter(last: Node, block: HTMLElement, range: Range, view: Window): boolean {
  const walker = block.ownerDocument.createTreeWalker(block.ownerDocument.documentElement, NodeFilter.SHOW_TEXT)
  walker.currentNode = last
  for (let next = walker.nextNode(); next && range.comparePoint(next, 0) <= 0; next = walker.nextNode()) {
    const length = next.nodeValue?.length ?? 0
    if (rectsOf(next, 0, length).length > 0 && blockOf(next, view) !== block) return true
  }
  return false
}

/** The characters of `node` that `range` selects, null where the page highlights none. */
function selectedPart(node: Text | HTMLBRElement, range: Range, style: CSSStyleDeclaration): readonly [start: number, end: number] | null {
  const start = node === range.startContainer ? range.startOffset : 0
  const end = node === range.endContainer ? range.endOffset : node instanceof Text ? node.length : 1
  return start < end && style.visibility === 'visible' ? [start, end] : null
}

function readRange(root: HTMLElement, range: Range, view: Window & typeof globalThis, shape: SelectionShape, local: LocalBox, styles: SelectionStyles): ElementSelection {
  const runs = new Map<HTMLElement, Run[]>()
  const lastOf = new Map<HTMLElement, Node>()
  const selectable = new Map<Element, boolean>()
  const recolored: RecoloredText[] = []
  const isReadable = remembered((block: HTMLElement) => isHorizontal(view.getComputedStyle(block)) && sharesTransform(root, block, view))
  /** The block whose lines hold `node`, null where its text is not read. */
  const readableBlock = (node: Node) => {
    const block = blockOf(node, view)
    return block && root.contains(block) && isReadable(block) ? block : null
  }
  const add = (block: HTMLElement, own: readonly Run[]) => { runs.set(block, [...runs.get(block) ?? [], ...own]) }
  const readText = (node: Text | HTMLBRElement, parent: Element) => {
    const style = view.getComputedStyle(parent)
    const part = isSelectable(parent, selectable) ? selectedPart(node, range, style) : null
    const block = part && readableBlock(node)
    if (!block) return
    const [start, end] = part
    const rects = node instanceof Text ? rectsOf(node, start, end) : [...node.getClientRects()]
    if (rects.length === 0) return
    lastOf.set(block, node)
    const { background: color, text, line } = styles.styleOf(parent)
    const keepsSpaces = KEEPS_SPACES.test(style.whiteSpace)
    const breaks = node instanceof HTMLBRElement || (keepsSpaces && node.data[end - 1] === '\n')
    add(block, runsOf(rects, breaks, local, { color, line, keepsSpaces }))
    if (text === null || !(node instanceof Text)) return
    const index = [...parent.childNodes].filter((child) => child instanceof Text).indexOf(node)
    recolored.push({ parent, index, start, end, color: text })
  }
  const within = root.contains(range.commonAncestorContainer) ? range.commonAncestorContainer : root
  for (const node of contentIn(within)) {
    const parent = node.parentElement
    if (!parent || !range.intersectsNode(node)) continue
    if (node instanceof Text || node instanceof HTMLBRElement) {
      readText(node, parent)
      continue
    }
    const style = view.getComputedStyle(node)
    const holder = isInlineBox(node, style.display) ? readableBlock(node) : null
    if (holder) add(holder, [inlineBox(node, style, local)])
  }
  const blocks = [...runs].map(([element, own]) => {
    const lines = linesOf(own)
    const style = view.getComputedStyle(element)
    const [line, content] = [lines.at(-1), lastOf.get(element)]
    if (line && content && !isInlineBox(element, style.display) && leavesAfter(content, element, range, view)) line.goesOn = true
    const around = paddingBox(local(element.getBoundingClientRect(), element), style)
    const [left, end] = [Number.parseFloat(style.paddingLeft) || 0, Number.parseFloat(style.paddingRight) || 0]
    const drawn = filledBoxes(lines, {
      shape, edges: [around.x + left, right(around) - end], rtl: style.direction === 'rtl', lineExtent: lineExtents(element, view, shape, local, styles),
    })
    return blockWith(element, drawn, around, view)
  })
  return { blocks, recolored }
}

/** The text fields a document selection holds whole. Firefox leaves their values unhighlighted. */
function fieldsIn(root: HTMLElement, range: Range, shape: SelectionShape): TextField[] {
  if (shape === 'font-box') return []
  return [...root.querySelectorAll('input, textarea')].filter(isTextField).filter((field) => {
    const own = field.ownerDocument.createRange()
    own.selectNode(field)
    return range.compareBoundaryPoints(Range.START_TO_START, own) <= 0 && range.compareBoundaryPoints(Range.END_TO_END, own) >= 0
  })
}

/** The selection the page shows under `root`, or null when it shows none. */
export function readTextSelection(root: HTMLElement): ElementSelection | null {
  const doc = root.ownerDocument
  const view = doc.defaultView
  const local = view && rootSpace(root, view)
  if (!view || !local) return null
  const shape = shapeOf(view)
  const styles = createSelectionStyles(view, shape)
  const { activeElement } = doc
  const focused = isTextField(activeElement) && root.contains(activeElement)
    ? [{ field: activeElement, start: activeElement.selectionStart ?? 0, end: activeElement.selectionEnd ?? 0, goesOn: false }]
    : []
  const selection = doc.getSelection()
  const ranges = selection && !selection.isCollapsed ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index)) : []
  const inside = ranges.filter((range) => range.intersectsNode(root))
  const read = (isUpright(root, view) ? inside : []).map((range) => readRange(root, range, view, shape, local, styles))
  const covered = inside.flatMap((range) => fieldsIn(root, range, shape).filter((field) => field !== activeElement))
    .map((field) => ({ field, start: 0, end: field.value.length, goesOn: true }))
  const fields = [...focused, ...covered].filter(({ field }) => sharesTransform(root, field, view)).map((field) => readField(field, view, shape, local, styles))
  const blocks = [...fields, ...read.flatMap((found) => found.blocks)].filter((block) => block !== null).filter(({ boxes }) => boxes.length > 0)
  return blocks.length > 0 ? { blocks, recolored: read.flatMap((found) => found.recolored) } : null
}
