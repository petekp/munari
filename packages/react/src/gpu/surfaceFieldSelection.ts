// Lifting field selection — a text field's selection drawn on the /gpu
// lifting copy.
//
// The law: the copy shows a text field's selection as Chrome paints it. A
// focused field's selection lives in its UA shadow tree, which no Range or
// Highlight reaches, and the unfocused copy paints none. Chrome also paints the
// whole value of an unfocused text field that a document selection contains,
// with a space-wide column after it, as at a line end. A hidden element with
// the field's text styles lays its value out where the field does; its line
// boxes become background layers on the copy's field, under the field's text.
// Without them a document selection across the gpu-studio flight card lost
// the note field's highlight on lift: 2,248 to 2,291 px at DPR 1 in
// probe:selection-copy (2026-12-09). A field at its native appearance is left
// undrawn: a background layer changes how Chrome draws its border, 1,140 to
// 1,152 px at up to 222 levels at DPR 1. clientWidth and clientHeight round
// to whole pixels; a 37.5 px field's centred text sat a quarter pixel low
// with them, one device row at DPR 2.
//
// Ownership: surfaceSelectionCopy calls this and owns the line measurement,
// rounding origin and layer helpers; this module reads the field and places
// its boxes.

import { fragmentsOf, mapNode, measureLines, prependLayers, roundingOrigin, TRANSPARENT, type Box } from './surfaceSelectionCopy'

const FIELD_TEXT_PROPERTIES = [
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-variant', 'font-feature-settings',
  'font-variation-settings', 'font-kerning', 'font-optical-sizing', 'line-height', 'letter-spacing', 'word-spacing',
  'text-transform', 'text-indent', 'text-align', 'tab-size', 'text-rendering', 'direction', '-webkit-text-security',
  'overflow-wrap', 'word-break', 'hyphens',
] as const

type TextField = HTMLInputElement | HTMLTextAreaElement

// Input types whose value Chrome lays out as text in the field.
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password'])

const isTextField = (element: Element): element is TextField =>
  element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(element.type))

interface FieldSelection {
  field: TextField
  start: number
  end: number
  // A document selection that contains the field goes on past its value, so
  // Chrome adds a space-wide column after the last character, as at a line end.
  continuesPast: boolean
}

// Chrome paints a text field with its native appearance until the page gives
// it a border or a background, and drops that appearance once the copy's
// field has a background image. A field still at its native appearance is
// left without a selection, as the copy shows it unselected.
const AUTHORED_PROPERTIES = ['background-color', 'background-image', ...['top', 'right', 'bottom', 'left'].flatMap((side) => [`border-${side}-style`, `border-${side}-width`, `border-${side}-color`])]

function hasNativeAppearance(field: TextField, view: Window): boolean {
  const style = view.getComputedStyle(field)
  if (style.appearance === 'none') return false
  const doc = field.ownerDocument
  const plain = doc.createElement(field.localName)
  if (field instanceof HTMLInputElement) plain.setAttribute('type', field.type)
  // A page rule for the tag, such as `input { border: ... }`, matches this field too.
  plain.style.cssText = 'all: revert'
  plain.style.colorScheme = style.colorScheme
  doc.documentElement.append(plain)
  const base = view.getComputedStyle(plain)
  const unstyled = AUTHORED_PROPERTIES.every((property) => base.getPropertyValue(property) === style.getPropertyValue(property))
  plain.remove()
  return unstyled
}

function containsNode(range: Range, node: Node, doc: Document): boolean {
  const own = doc.createRange()
  own.selectNode(node)
  return range.compareBoundaryPoints(Range.START_TO_START, own) <= 0 && range.compareBoundaryPoints(Range.END_TO_END, own) >= 0
}

// The focused field paints its own selection. Chrome paints the whole value of
// any other text field that a document selection contains.
function selectedFields(live: HTMLElement): FieldSelection[] {
  const doc = live.ownerDocument
  const view = doc.defaultView
  const selection = doc.getSelection()
  const ranges = selection && !selection.isCollapsed ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index)) : []
  const found: FieldSelection[] = []
  for (const field of live.querySelectorAll('input, textarea')) {
    if (!isTextField(field) || field.value === '') continue
    if (field === doc.activeElement) {
      const { selectionStart, selectionEnd } = field
      if (selectionStart !== null && selectionEnd !== null && selectionStart < selectionEnd) found.push({ field, start: selectionStart, end: selectionEnd, continuesPast: false })
    } else if (ranges.some((range) => containsNode(range, field, doc))) {
      found.push({ field, start: 0, end: field.value.length, continuesPast: true })
    }
  }
  return view ? found.filter(({ field }) => !hasNativeAppearance(field, view)) : []
}

interface ContentBox {
  borderLeft: number
  borderTop: number
  padLeft: number
  padTop: number
  paddingWidth: number
  paddingHeight: number
  contentWidth: number
  contentHeight: number
}

function contentBoxOf(field: TextField, style: CSSStyleDeclaration, frame: DOMRect): ContentBox {
  const px = (value: string) => Number.parseFloat(value) || 0
  const [borderLeft, borderTop, borderRight, borderBottom] = [px(style.borderLeftWidth), px(style.borderTopWidth), px(style.borderRightWidth), px(style.borderBottomWidth)]
  const [padLeft, padTop, padRight, padBottom] = [px(style.paddingLeft), px(style.paddingTop), px(style.paddingRight), px(style.paddingBottom)]
  // Only a textarea's scrollbars come from clientWidth and clientHeight
  // (preamble); an input has none, and Chrome reports its clientWidth without
  // its padding.
  const hasScrollbars = field instanceof HTMLTextAreaElement
  const scrollbarX = hasScrollbars ? Math.max(0, field.offsetWidth - field.clientWidth - borderLeft - borderRight) : 0
  const scrollbarY = hasScrollbars ? Math.max(0, field.offsetHeight - field.clientHeight - borderTop - borderBottom) : 0
  const paddingWidth = frame.width - borderLeft - borderRight - scrollbarX
  const paddingHeight = frame.height - borderTop - borderBottom - scrollbarY
  return { borderLeft, borderTop, padLeft, padTop, paddingWidth, paddingHeight, contentWidth: paddingWidth - padLeft - padRight, contentHeight: paddingHeight - padTop - padBottom }
}

export function drawFieldSelection(live: HTMLElement, copy: HTMLElement): void {
  for (const selected of selectedFields(live)) drawField(live, copy, selected)
}

function drawField(live: HTMLElement, copy: HTMLElement, { field, start, end, continuesPast }: FieldSelection): void {
  const target = mapNode(live, copy, field)
  const doc = live.ownerDocument
  const view = doc.defaultView
  if (!(target instanceof HTMLElement) || !view) return
  const style = view.getComputedStyle(field)
  const singleLine = field instanceof HTMLInputElement
  const frame = field.getBoundingClientRect()
  const { borderLeft, borderTop, padLeft, padTop, paddingWidth, paddingHeight, contentWidth, contentHeight } = contentBoxOf(field, style, frame)
  const measure = doc.createElement('div')
  for (const property of FIELD_TEXT_PROPERTIES) measure.style.setProperty(property, style.getPropertyValue(property))
  measure.style.setProperty('white-space', singleLine ? 'pre' : style.whiteSpace)
  measure.style.cssText += `;position:fixed;left:0;top:0;margin:0;padding:0;border:0;visibility:hidden;width:${contentWidth}px`
  measure.textContent = field.value
  doc.documentElement.append(measure)
  const height = measure.getBoundingClientRect().height
  const left = frame.left + borderLeft + padLeft - field.scrollLeft
  const top = singleLine ? frame.top + borderTop + padTop + (contentHeight - height) / 2 : frame.top + borderTop + padTop - field.scrollTop
  measure.style.transform = `translate(${left}px, ${top}px)`
  const text = measure.firstChild
  const range = doc.createRange()
  if (text instanceof Text) {
    range.setStart(text, start)
    range.setEnd(text, end)
  }
  const fragments = text instanceof Text ? fragmentsOf(range, view) : []
  const lines = measureLines(fragments, doc)
  measure.style.cssText = 'position:fixed;background-color:Highlight'
  const systemColor = view.getComputedStyle(measure).backgroundColor
  measure.remove()

  const selected = view.getComputedStyle(field, '::selection').backgroundColor
  const color = selected && selected !== TRANSPARENT ? selected : systemColor
  // Each edge rounds to device pixels from the layer's origin, as Chrome
  // rounds a selection (surfaceSelectionCopy), then becomes field-relative.
  const dpr = view.devicePixelRatio || 1
  const snap = (v: number) => Math.round(v * dpr) / dpr
  const copyFrame = target.getBoundingClientRect()
  const [shiftX, shiftY] = [copyFrame.left - frame.left, copyFrame.top - frame.top]
  const layer = roundingOrigin(target, view)
  const rx = (v: number) => layer.left + snap(v + shiftX - layer.left) - copyFrame.left
  const ry = (v: number) => layer.top + snap(v + shiftY - layer.top) - copyFrame.top
  const clipLeft = frame.left + borderLeft + (singleLine ? padLeft : 0)
  const clipTop = frame.top + borderTop + (singleLine ? padTop : 0)
  const clipRight = singleLine ? clipLeft + contentWidth : frame.left + borderLeft + paddingWidth
  const clipBottom = singleLine ? clipTop + contentHeight : frame.top + borderTop + paddingHeight
  const boxes: Box[] = []
  fragments.forEach((fragment, i) => {
    const [lineTop, lineBottom, space] = lines[i] ?? [0, 0, 0]
    const next = fragments[i + 1]
    const continues = next === undefined ? continuesPast : !fragment.endsRange && lines[i + 1]?.[0] !== lineTop
    const x0 = rx(Math.max(fragment.rect.left, clipLeft))
    const x1 = rx(Math.min(fragment.rect.right + (continues ? space : 0), clipRight))
    const y0 = ry(Math.max(lineTop, clipTop))
    const y1 = ry(Math.min(lineBottom, clipBottom))
    if (x1 > x0 && y1 > y0) boxes.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, color })
  })
  if (boxes.length) prependLayers(target, boxes, view)
}
