// Lifting field selection — a text field's selection drawn on the /gpu
// lifting copy.
//
// The law: the copy shows a text field's selection as Chrome paints it. A
// focused field's selection lives in its UA shadow tree, which no Range or
// Highlight reaches, and the unfocused copy paints none. Chrome also paints the
// whole value of an unfocused text field that a document selection contains,
// with a space-wide column after it, as at a line end. Core's fieldText lays the
// value out where the field does; its line boxes become background layers on
// the copy's field, under the field's text.
// Without them a document selection across the gpu-studio flight card lost
// the note field's highlight on lift: 2,248 to 2,291 px at DPR 1 in
// probe:selection-copy (2026-12-09). A field at its native appearance is left
// undrawn: a background layer changes how Chrome draws its border, 1,140 to
// 1,152 px at up to 222 levels at DPR 1.
//
// Ownership: surfaceSelectionCopy calls this and owns the line measurement,
// rounding origin and layer helpers; this module reads the field and places
// its boxes.

import { roundDevicePx, withFieldText } from '@munari/core'
import { hasNativeAppearance } from '../nativeAppearance'
import { fragmentsOf, mapNode, measureLines, prependLayers, roundingOrigin, TRANSPARENT, type Box } from './surfaceSelectionCopy'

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

export function drawFieldSelection(live: HTMLElement, copy: HTMLElement): void {
  for (const selected of selectedFields(live)) drawField(live, copy, selected)
}

function drawField(live: HTMLElement, copy: HTMLElement, { field, start, end, continuesPast }: FieldSelection): void {
  const target = mapNode(live, copy, field)
  const doc = live.ownerDocument
  const view = doc.defaultView
  if (!(target instanceof HTMLElement) || !view) return
  const style = view.getComputedStyle(field)
  const frame = field.getBoundingClientRect()
  const { fragments, lines, shift, shown, systemColor } = withFieldText(field, style, frame, field.value, (laid) => {
    const node = laid.text.firstChild
    const range = doc.createRange()
    if (node) {
      range.setStart(node, start)
      range.setEnd(node, end)
    }
    const found = node ? fragmentsOf(range, view) : []
    const measured = measureLines(found, doc)
    // The closed root starts at the light scheme, and a system colour follows the scheme.
    laid.text.style.colorScheme = style.colorScheme
    laid.text.style.backgroundColor = 'Highlight'
    return { ...laid, fragments: found, lines: measured, systemColor: view.getComputedStyle(laid.text).backgroundColor }
  })

  const selected = view.getComputedStyle(field, '::selection').backgroundColor
  const color = selected && selected !== TRANSPARENT ? selected : systemColor
  // Each edge rounds to device pixels from the layer's origin, as Chrome
  // rounds a selection (surfaceSelectionCopy), then becomes field-relative.
  const dpr = view.devicePixelRatio || 1
  const snap = (v: number) => roundDevicePx(v * dpr) / dpr
  const copyFrame = target.getBoundingClientRect()
  const [shiftX, shiftY] = [copyFrame.left - frame.left, copyFrame.top - frame.top]
  const layer = roundingOrigin(target, view)
  const rx = (v: number) => layer.left + snap(v + shiftX - layer.left) - copyFrame.left
  const ry = (v: number) => layer.top + snap(v + shiftY - layer.top) - copyFrame.top
  const boxes: Box[] = []
  fragments.forEach((fragment, i) => {
    const [lineTop, lineBottom, space] = lines[i] ?? [0, 0, 0]
    const next = fragments[i + 1]
    const continues = next === undefined ? continuesPast : !fragment.endsRange && lines[i + 1]?.[0] !== lineTop
    const x0 = rx(Math.max(fragment.rect.left + shift[0], shown.x))
    const x1 = rx(Math.min(fragment.rect.right + shift[0] + (continues ? space : 0), shown.x + shown.width))
    const y0 = ry(Math.max(lineTop + shift[1], shown.y))
    const y1 = ry(Math.min(lineBottom + shift[1], shown.y + shown.height))
    if (x1 > x0 && y1 > y0) boxes.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, color })
  })
  if (boxes.length) prependLayers(target, boxes, view)
}
