// Text point — the text position nearest a point, read from the layout.
//
// The law: reading it changes nothing on the page. The browser's own answer,
// caretPositionFromPoint, sees only what lies on top, and the canvas covers the
// content for as long as a press on it lasts. Clearing the way for that call
// wrote to every element above the point on every pointer move, where page
// observers and snapDOM's style cache saw it (2026-12-22, decisions.md #141).
//
// The nearest line is found first, then the nearest text on it, then the
// character. A field hides its text from a Range, so fieldText.ts lays the value
// out again.
//
// Ownership: this module answers where. textPlacement.ts selects.

import { withFieldText } from '../paint/fieldText'
import type { TextField } from '../paint/textCaret'
import { isSelectable } from '../paint/userSelect'

export interface TextPoint {
  readonly node: Text
  readonly offset: number
}

interface TextBox {
  readonly node: Text
  readonly rect: DOMRect
}

const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u
/** Farther than any line reaches, and still a number a distance can be taken from. */
const LINE_END_PX = 1e7

const flowsInline = (element: Element) => /^(inline|contents)/.test(getComputedStyle(element).display)

/** The nearest element around `node` that starts a line of its own. */
export function blockAround(node: Node): Element | null {
  let element = node instanceof Element ? node : node.parentElement
  while (element?.parentElement && flowsInline(element)) element = element.parentElement
  return element
}

/** The first index from `low` that passes, or `high`. Every index after the first one must pass too. */
function firstIndex(low: number, high: number, passes: (index: number) => boolean): number {
  let [from, to] = [low, high]
  while (from < to) {
    const middle = (from + to) >> 1
    if (passes(middle)) to = middle
    else from = middle + 1
  }
  return from
}

/** Where a caret can stand in `text`: before each grapheme. */
function graphemeStarts(text: string): number[] {
  if ('Segmenter' in Intl) return Array.from(new Intl.Segmenter().segment(text), ({ index }) => index)
  let index = 0
  return Array.from(text, (character) => (index += character.length) - character.length)
}

/** The boxes of the selectable text under `scope`, one for each line a text node is on. */
function textBoxes(scope: Element): TextBox[] {
  const range = scope.ownerDocument.createRange()
  const texts = scope.ownerDocument.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
  const boxes: TextBox[] = []
  const known = new Map<Element, boolean>()
  while (texts.nextNode()) {
    const { currentNode: node } = texts
    if (!(node instanceof Text) || !node.parentElement) continue
    range.selectNodeContents(node)
    const rects = [...range.getClientRects()].filter((rect) => rect.height > 0)
    if (rects.length === 0) continue
    if (isSelectable(node.parentElement, known)) boxes.push(...rects.map((rect) => ({ node, rect })))
  }
  return boxes
}

const middleOf = ({ rect }: TextBox) => rect.top + rect.height / 2
const below = ({ rect }: TextBox, y: number) => Math.max(rect.top - y, y - rect.bottom, 0)
const beside = ({ rect }: TextBox, x: number) => Math.max(rect.left - x, x - rect.right, 0)

/**
 * On macOS a point above a block's first line is at its start, and one below its
 * last line is at its end. Elsewhere the point keeps its x.
 */
function lineEndPast(nearest: TextBox, boxes: readonly TextBox[], y: number): number | null {
  const block = blockAround(nearest.node)
  if (!block) return null
  const { lineHeight, direction } = getComputedStyle(block)
  const halfLine = Math.max(nearest.rect.height, Number.parseFloat(lineHeight) || 0) / 2
  const above = y < middleOf(nearest) - halfLine
  if (!above && y <= middleOf(nearest) + halfLine) return null
  const isOuterLine = !boxes.some((box) => (above ? box.rect.bottom <= nearest.rect.top : box.rect.top >= nearest.rect.bottom) && blockAround(box.node) === block)
  if (!isOuterLine) return null
  return above === (direction === 'rtl') ? LINE_END_PX : -LINE_END_PX
}

/** The position in `node`, on the line `rect` lies on, nearest `x`. */
function offsetOnLine({ node, rect }: TextBox, x: number): number {
  const text = node.data
  const range = node.ownerDocument.createRange()
  const boxOf = (start: number, end: number) => {
    range.setStart(node, start)
    range.setEnd(node, end)
    return range.getBoundingClientRect()
  }
  const line = rect.top + rect.height / 2
  const start = firstIndex(1, text.length, (index) => {
    const before = boxOf(0, index)
    return before.height > 0 && before.bottom > line
  }) - 1
  const end = firstIndex(start + 1, text.length, (index) => {
    const own = boxOf(index, index + 1)
    if (own.height > 0) return own.top > line
    const rest = boxOf(index, text.length)
    return rest.height === 0 || rest.top > line
  })
  const stops = [...graphemeStarts(text.slice(start, end)).map((index) => start + index), end]
  const stop = (index: number) => stops[index] ?? end
  // The caret stands before a line break, and before the space a line wraps at.
  const trailsLine = (index: number) => /\s/.test(text.slice(stop(index), stop(index + 1))) && boxOf(stop(index), stop(index + 1)).width === 0
  while (stops.length > 1 && trailsLine(stops.length - 2)) stops.pop()
  const last = stops.length - 1

  if (!RIGHT_TO_LEFT.test(text.slice(start, end))) {
    return stop(firstIndex(0, last, (index) => {
      const own = boxOf(stop(index), stop(index + 1))
      if (own.width > 0) return x < own.left + own.width / 2
      const before = boxOf(start, stop(index + 1))
      return before.width > 0 && before.right > x
    }))
  }
  const baseIsRightToLeft = node.parentElement !== null && getComputedStyle(node.parentElement).direction === 'rtl'
  let nearest = { offset: start, gap: Number.POSITIVE_INFINITY }
  for (let index = 0; index < last; index++) {
    const own = boxOf(stop(index), stop(index + 1))
    const gap = Math.max(own.left - x, x - own.right, 0)
    if (own.width === 0 || gap >= nearest.gap) continue
    const grapheme = text.slice(stop(index), stop(index + 1))
    const isRightToLeft = RIGHT_TO_LEFT.test(grapheme) || (baseIsRightToLeft && !LETTER_OR_DIGIT.test(grapheme))
    const isBefore = (x < own.left + own.width / 2) !== isRightToLeft
    nearest = { offset: stop(isBefore ? index : index + 1), gap }
  }
  return nearest.offset
}

/** The text position under `scope` nearest the client point, or null when no text there can be selected. */
export function textPointIn(scope: Element, x: number, y: number, pastLinesIsEnd: boolean): TextPoint | null {
  const boxes = textBoxes(scope)
  const [first] = boxes
  if (!first) return null
  const nearest = boxes.reduce((best, box) => (below(box, y) < below(best, y) ? box : best), first)
  const at = (pastLinesIsEnd ? lineEndPast(nearest, boxes, y) : null) ?? x
  const line = middleOf(nearest)
  const box = boxes.reduce((best, next) => {
    const isOnLine = next.rect.top <= line && next.rect.bottom >= line
    return isOnLine && beside(next, at) < beside(best, at) ? next : best
  }, nearest)
  return { node: box.node, offset: offsetOnLine(box, at) }
}

/** The position in `field`'s value nearest the client point. */
export function fieldOffsetAt(field: TextField, x: number, y: number, pastLinesIsEnd: boolean): number {
  const frame = field.getBoundingClientRect()
  // `offsetWidth` and `offsetHeight` are rounded to whole px, so a smaller difference is no scale.
  const scaleOf = (size: number, whole: number) => (whole === 0 || Math.abs(size - whole) < 1 ? 1 : size / whole)
  const [scaleX, scaleY] = [scaleOf(frame.width, field.offsetWidth), scaleOf(frame.height, field.offsetHeight)]
  const own = { x: 0, y: 0, width: frame.width / scaleX, height: frame.height / scaleY }
  return withFieldText(field, getComputedStyle(field), own, field.value, ({ text, shift }) => {
    const point = textPointIn(text, (x - frame.left) / scaleX - shift[0], (y - frame.top) / scaleY - shift[1], pastLinesIsEnd)
    return Math.min(point?.offset ?? 0, field.value.length)
  })
}
