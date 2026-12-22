// Text caret — where the page draws the caret of the focused text, read from
// the DOM as a box in the captured element's own CSS px.
//
// The law: null wherever the page draws no caret. That is a selected range, a
// transparent `caret-color`, a window without focus and a caret scrolled out
// of its field. Chrome draws a caret 1 CSS px wide and as tall as the font box,
// on whole CSS px at every DPR. In a read-only field it draws one that does
// not blink (Chrome 159, 2026-12-22, DPR 1 and 2).
//
// A Range reads the caret in editable text. A field hides its text from one, so
// fieldText.ts lays the value out again.
//
// Client rects carry every transform above the root, and a capture draws none
// of them. A flat transform is undone here. A projected one is not, so text
// under a perspective tilt on the page has no caret.
//
// Ownership: this module reads. storeCaret.ts decides when, and draws.

import { individualScale } from '../mapping/surfaceAnchors'
import { withFieldText, type Box } from './fieldText'

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'password', 'email', 'number'])

export type TextField = HTMLInputElement | HTMLTextAreaElement

export interface TextCaret {
  /** CSS px from the root's top left corner. */
  readonly x: number
  readonly y: number
  readonly height: number
  readonly color: string
  readonly opacity: number
  /** The page does not blink it. */
  readonly still: boolean
}

export type LocalBox = (rect: DOMRect, element?: HTMLElement) => Box

export function isTextField(element: Element | null): element is TextField {
  return element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(element.type))
}

/** The focused element under `root` that can hold a caret, or null. */
export function focusedText(root: HTMLElement): HTMLElement | null {
  const active = root.ownerDocument.activeElement
  if (!(active instanceof HTMLElement) || !root.contains(active)) return null
  return isTextField(active) || active.isContentEditable ? active : null
}

type Plane = readonly [a: number, b: number, c: number, d: number]

/** The planar part of a computed `transform`, or null when it projects. */
function planeOf(value: string): Plane | null {
  if (value === '' || value === 'none') return [1, 0, 0, 1]
  const entries = (/\(([^)]*)\)/.exec(value)?.[1] ?? '').split(',').map(Number)
  const at = (index: number) => entries[index] ?? Number.NaN
  if (entries.length === 6) return [at(0), at(1), at(2), at(3)]
  const w = at(15)
  return at(3) === 0 && at(7) === 0 && w > 0 ? [at(0) / w, at(1) / w, at(4) / w, at(5) / w] : null
}

function radiansOf(rotate: string): number | null {
  if (rotate === '' || rotate === 'none') return 0
  const degrees = /^(-?[\d.e-]+)deg$/.exec(rotate)?.[1]
  return degrees === undefined ? null : (Number(degrees) * Math.PI) / 180
}

const compose = ([ma, mb, mc, md]: Plane, [a, b, c, d]: Plane): Plane =>
  [ma * a + mc * b, mb * a + md * b, ma * c + mc * d, mb * c + md * d]

/** Every transform on `root` and above it as one plane, or null under a projection. */
function planeAbove(root: HTMLElement, view: Window): Plane | null {
  let all: Plane = [1, 0, 0, 1]
  for (let node: Element | null = root; node; node = node.parentElement) {
    const style = view.getComputedStyle(node)
    const own = planeOf(style.transform)
    const scale = individualScale(style.scale ?? '')
    const angle = radiansOf(style.rotate ?? '')
    if (!own || !scale || angle === null) return null
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
    all = compose([cos * scale[0], sin * scale[0], -sin * scale[1], cos * scale[1]], compose(own, all))
  }
  return all
}

const isSamePlane = (own: Plane | null, other: Plane) => own !== null && own.every((factor, index) => Math.abs(factor - (other[index] ?? 0)) < 1e-6)

/** Whether `element` is drawn with `root`'s transform and none of its own. */
export function sharesTransform(root: HTMLElement, element: HTMLElement, view: Window): boolean {
  const above = planeAbove(root, view)
  return above !== null && isSamePlane(planeAbove(element, view), above)
}

/** Whether `root` is scaled at most, so that a client rect of its text is the text's own box. */
export function isUpright(root: HTMLElement, view: Window): boolean {
  const [a, b, c, d] = planeAbove(root, view) ?? [0, 0, 0, 0]
  return isSamePlane([a, b, c, d], [a, 0, 0, d]) && a > 0 && d > 0
}

/** Maps a client rect to CSS px from `root`'s corner, or null under a projection. */
export function rootSpace(root: HTMLElement, view: Window): LocalBox | null {
  const plane = planeAbove(root, view)
  if (!plane) return null
  const [a, b, c, d] = plane
  const area = a * d - b * c
  const frame = root.getBoundingClientRect()
  const span = Math.abs(a) * root.offsetWidth + Math.abs(c) * root.offsetHeight
  // An ancestor's `perspective` shows as a box these factors do not explain.
  // `offsetWidth` and `offsetHeight` are rounded to whole px.
  const explained = Math.abs(span - frame.width) < 1 + Math.abs(a) + Math.abs(c)
  if (!explained || Math.abs(area) < 1e-6) return null
  const upright = Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6
  const [width, height] = upright ? [frame.width / a, frame.height / d] : [root.offsetWidth, root.offsetHeight]
  // The client rect of a turned box bounds it: only its centre maps back. A
  // caret has no width, so its length is the diagonal of its bounds.
  const turnedSize = (rect: DOMRect, element?: HTMLElement) => element
    ? [element.offsetWidth, element.offsetHeight] as const
    : [0, Math.hypot(rect.width, rect.height) / Math.hypot(c, d)] as const
  return (rect, element) => {
    const dx = rect.left + rect.width / 2 - frame.left - frame.width / 2
    const dy = rect.top + rect.height / 2 - frame.top - frame.height / 2
    const [w, h] = upright ? [rect.width / a, rect.height / d] : turnedSize(rect, element)
    return { x: (d * dx - c * dy) / area + (width - w) / 2, y: (a * dy - b * dx) / area + (height - h) / 2, width: w, height: h }
  }
}

/** `element`'s box in CSS px from `root`'s corner, or null under a projection. */
export function boxUnder(root: HTMLElement, element: HTMLElement): Box | null {
  const view = root.ownerDocument.defaultView
  return view && (rootSpace(root, view)?.(element.getBoundingClientRect(), element) ?? null)
}

/** The caret at `offset` of `value`, laid out as `element` lays its text out in the border box `frame`. */
function caretInText(element: HTMLElement, style: CSSStyleDeclaration, frame: Box, value: string, offset: number): Box | null {
  return withFieldText(element, style, frame, value, ({ text, shift, content, shown }) => {
    const range = element.ownerDocument.createRange()
    if (text.firstChild) range.setStart(text.firstChild, Math.min(offset, value.length))
    range.collapse(true)
    const at = [...range.getClientRects()].at(-1)
    if (!at) return null
    const [x, y] = [at.left + shift[0], at.top + shift[1]]
    if (x < content.x - 1 || x > content.x + content.width + 1) return null
    const top = Math.max(y, shown.y)
    const bottom = Math.min(y + at.height, shown.y + shown.height)
    return { x: Math.max(content.x, Math.min(x, content.x + content.width - 1)), y: top, width: 0, height: bottom - top }
  })
}

function caretInSelection(entry: HTMLElement, style: CSSStyleDeclaration, local: LocalBox): Box | null {
  const selection = entry.ownerDocument.getSelection()
  if (!selection?.isCollapsed || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!entry.contains(range.startContainer)) return null
  const rect = [...range.getClientRects()].at(-1)
  if (rect) return local(rect)
  // An empty line has no text to measure. Its `<br>` holds the line's box.
  const child = range.startContainer.childNodes[range.startOffset] ?? range.startContainer.lastChild
  if (child instanceof HTMLBRElement) return local(child.getBoundingClientRect())
  return entry.childNodes.length === 0 ? caretInText(entry, style, local(entry.getBoundingClientRect(), entry), '', 0) : null
}

/** `caret` as the clips and opacities from `entry` up to `root` leave it, or null when they hide it. */
function clippedCaret(entry: HTMLElement, root: HTMLElement, caret: Box, view: Window, local: LocalBox) {
  let [top, bottom, opacity] = [caret.y, caret.y + caret.height, 1]
  const x = Math.floor(caret.x)
  for (let node: HTMLElement | null = entry; node; node = node === root ? null : node.parentElement) {
    const style = view.getComputedStyle(node)
    const alpha = Number.parseFloat(style.opacity)
    if (Number.isFinite(alpha)) opacity *= alpha
    const clips = !isTextField(node) && !/^(visible)?$/.test(style.overflow)
    if (!clips) continue
    const box = local(node.getBoundingClientRect(), node)
    if (x + 1 <= box.x || x >= box.x + box.width) return null
    top = Math.max(top, box.y)
    bottom = Math.min(bottom, box.y + box.height)
  }
  const y = Math.round(top)
  const height = Math.round(bottom) - y
  return height > 0 && opacity > 0 ? { x, y, height, opacity } : null
}

/**
 * The caret the page draws under `root`, or null when it draws none.
 * `offsetOf` answers where the caret stands in a field, or null for a range.
 */
export function readTextCaret(root: HTMLElement, offsetOf: (field: TextField) => number | null): TextCaret | null {
  const entry = focusedText(root)
  const view = root.ownerDocument.defaultView
  if (!entry || !view || !root.ownerDocument.hasFocus()) return null
  const style = view.getComputedStyle(entry)
  const anchor = isTextField(entry) ? null : root.ownerDocument.getSelection()?.anchorNode
  const holder = anchor instanceof Element ? anchor : anchor?.parentElement
  const { caretColor, color: textColor } = holder ? view.getComputedStyle(holder) : style
  const color = caretColor === 'auto' ? textColor : caretColor
  const transparent = /^transparent$|^rgba\(.*, 0\)$|\/ 0\)$/.test(color)
  const local = transparent ? null : rootSpace(root, view)
  if (!local) return null
  let caret: Box | null
  if (isTextField(entry)) {
    const offset = offsetOf(entry)
    caret = offset === null ? null : caretInText(entry, style, local(entry.getBoundingClientRect(), entry), entry.value, offset)
  } else caret = caretInSelection(entry, style, local)
  const shown = caret && clippedCaret(entry, root, caret, view, local)
  const readOnly = isTextField(entry) && entry.readOnly
  return shown && { ...shown, color, still: readOnly || style.getPropertyValue('caret-animation') === 'manual' }
}
