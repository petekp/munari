// Field text — a field's text laid out again where a Range can read it.
//
// The law: the page never sees the text. A field keeps its value in a UA shadow
// tree that no Range reaches, so the value is laid out a second time, inside a
// closed shadow root, and is gone when the read ends. Laid out in a plain
// element instead, a password stood in the page's own DOM twice a second, and
// every MutationObserver on the document received the node that held it, a
// session recorder's included (2026-12-22). The page's rules do not reach into
// the root either, so a `div` rule cannot change the measurement.
//
// A document has one such root, which a source holds while it has a caret or a
// selection, and a relayed press until its release. Added and removed for each
// read instead, its host changed the page on every blink, and snapDOM 3.10.1
// then read every style again.
//
// Sizes come from the border box, not from an input's clientWidth and
// clientHeight, which round to whole px. With those a 37.5 px field's centred
// text sat a quarter pixel low, one device row at DPR 2 (2026-12-09).
//
// Ownership: this module lays the text out and says where it lies in the field.
// textCaret.ts reads the caret from it, textSelection.ts and the /gpu lifting
// copy's surfaceFieldSelection.ts the selected lines.

const TEXT_PROPERTIES = [
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-variant', 'font-feature-settings',
  'font-variation-settings', 'font-kerning', 'font-optical-sizing', 'line-height', 'letter-spacing', 'word-spacing',
  'text-transform', 'text-indent', 'text-align', 'tab-size', 'text-rendering', 'direction', '-webkit-text-security',
  'overflow-wrap', 'word-break', 'hyphens',
] as const

/** Names what text styled as `style` measures: two styles with one key lay a text out alike. */
export const textStyleKey = (style: CSSStyleDeclaration) => TEXT_PROPERTIES.map((property) => style.getPropertyValue(property)).join('|')

const ZERO_WIDTH_SPACE = '\u{200b}'
const COMBINING_MARK = '\u{301}'

/**
 * Text the browser masks into as many bullets as `password`. Chrome draws one
 * for each grapheme, Firefox and WebKit one for each UTF-16 unit (Chrome 159,
 * Firefox 151, WebKit 26.5, 2026-12-22), so each stand-in keeps both counts.
 */
function passwordStandIn(password: string): string {
  if (!('Segmenter' in Intl)) return 'x'.repeat(password.length)
  const graphemes = new Intl.Segmenter().segment(password)
  return Array.from(graphemes, ({ segment }) => 'x' + COMBINING_MARK.repeat(segment.length - 1)).join('')
}

interface PrivateRoot {
  readonly host: HTMLElement
  readonly root: ShadowRoot
  holders: number
}

const privateRoots = new WeakMap<Document, PrivateRoot>()

function privateRootOf(doc: Document): PrivateRoot {
  const known = privateRoots.get(doc)
  if (known) return known
  const host = doc.createElement('div')
  host.style.cssText = 'all:initial!important;position:fixed!important;left:0!important;top:0!important;visibility:hidden!important'
  const made = { host, root: host.attachShadow({ mode: 'closed' }), holders: 0 }
  privateRoots.set(doc, made)
  return made
}

/** Keeps the document's private root on the page until the returned function is called, once. */
export function holdPrivateRoot(doc: Document): () => void {
  const own = privateRootOf(doc)
  own.holders++
  if (!own.host.isConnected) doc.documentElement.append(own.host)
  return () => {
    own.holders--
    if (own.holders === 0) own.host.remove()
  }
}

/** Calls `read` while `element` is laid out where no page script, rule or observer reaches it. */
export function withPrivateElement<T>(element: HTMLElement, read: () => T): T {
  const release = holdPrivateRoot(element.ownerDocument)
  privateRootOf(element.ownerDocument).root.append(element)
  try {
    return read()
  } finally {
    element.remove()
    release()
  }
}

/** Calls `read` with a private box that has the text styles of `style`. */
function withPrivateBox<T>(doc: Document, style: CSSStyleDeclaration, read: (box: HTMLElement) => T): T {
  const box = doc.createElement('div')
  for (const property of TEXT_PROPERTIES) box.style.setProperty(property, style.getPropertyValue(property))
  return withPrivateElement(box, () => read(box))
}

export interface TextLine {
  readonly height: number
  /** How far below the line's top the font box starts. Negative where the line is shorter. */
  readonly inset: number
  /** The width a line end adds to a selection. */
  readonly space: number
}

/** One line of text styled as `style`. */
export function measureTextLine(doc: Document, style: CSSStyleDeclaration): TextLine {
  return withPrivateBox(doc, style, (box) => {
    // A tab one space wide keeps the font's own advance, which shaping can
    // narrow. Client rects round to parts of a px, so a row of them is measured.
    const tabs = 64
    box.style.cssText += ';position:absolute;white-space:pre;text-indent:0;tab-size:1'
    box.textContent = '\t'.repeat(tabs)
    const line = box.getBoundingClientRect()
    const range = doc.createRange()
    range.selectNodeContents(box)
    return { height: line.height, inset: range.getBoundingClientRect().top - line.top, space: line.width / tabs }
  })
}

export interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface FieldText {
  /** Holds one text node with the shown value, or with a stand-in of the same length. */
  readonly text: HTMLElement
  /** What a client rect inside `text` adds to lie where the field draws it. */
  readonly shift: readonly [x: number, y: number]
  readonly content: Box
  /** Where the field shows its text: an input's content box, a textarea's padding box. */
  readonly shown: Box
}

/**
 * Whether an input lays its text out at its own `line-height`, given that text
 * in `line`. Chrome uses the font's normal one when the line is shorter than
 * that, or when a set `height` leaves more room than the line takes. This rule
 * placed 592 of 600 carets on Chrome's row and the rest 1 px off (Chrome
 * 159, 2026-12-22).
 */
function keepsLineHeight(input: HTMLInputElement, line: HTMLElement, room: number): boolean {
  const own = line.getBoundingClientRect().height
  const { lineHeight } = line.style
  line.style.lineHeight = 'normal'
  const normal = line.getBoundingClientRect().height
  line.style.lineHeight = lineHeight
  const autoHeight = String(input.computedStyleMap?.().get('height')) === 'auto'
  return own >= normal && (autoHeight || room <= own)
}

/**
 * Calls `read` with `value` laid out as `element` lays its text out in the
 * border box `frame`. The text is gone when this returns.
 */
export function withFieldText<T>(element: HTMLElement, style: CSSStyleDeclaration, frame: Box, value: string, read: (laid: FieldText) => T): T {
  const px = (name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0
  const singleLine = element instanceof HTMLInputElement
  const [borderX, borderY] = [px('border-left-width') + px('border-right-width'), px('border-top-width') + px('border-bottom-width')]
  const scrollbarX = singleLine ? 0 : Math.max(0, element.offsetWidth - element.clientWidth - borderX)
  const scrollbarY = singleLine ? 0 : Math.max(0, element.offsetHeight - element.clientHeight - borderY)
  const [padLeft, padTop] = [px('padding-left'), px('padding-top')]
  const padding = {
    x: frame.x + px('border-left-width'), y: frame.y + px('border-top-width'),
    width: frame.width - borderX - scrollbarX, height: frame.height - borderY - scrollbarY,
  }
  const content = {
    x: padding.x + padLeft, y: padding.y + padTop,
    width: padding.width - padLeft - px('padding-right'), height: padding.height - padTop - px('padding-bottom'),
  }
  return withPrivateBox(element.ownerDocument, style, (text) => {
    text.style.whiteSpace = singleLine ? 'pre' : style.whiteSpace
    text.style.width = `${content.width}px`
    const isPassword = singleLine && element.type === 'password'
    // Firefox reports `none` for a password field that it masks all the same.
    const reportsMask = !/^(none)?$/.test(style.getPropertyValue('-webkit-text-security'))
    if (isPassword && !reportsMask) text.style.setProperty('-webkit-text-security', 'disc')
    const shown = isPassword ? passwordStandIn(value) : value
    // A last line with no character of its own has no box to read.
    text.textContent = shown === '' || shown.endsWith('\n') ? shown + ZERO_WIDTH_SPACE : shown
    if (singleLine && !keepsLineHeight(element, text, content.height)) text.style.lineHeight = 'normal'
    const laid = text.getBoundingClientRect()
    const top = singleLine ? content.y + (content.height - laid.height) / 2 : content.y - element.scrollTop
    return read({ text, shift: [content.x - element.scrollLeft - laid.left, top - laid.top], content, shown: singleLine ? content : padding })
  })
}
