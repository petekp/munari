// Field text — a field's text laid out again where a Range can read it.
//
// The law: the page never sees the text. A field keeps its value in a UA shadow
// tree that no Range reaches, so the value is laid out a second time, inside a
// closed shadow root on a host that lives for one read. Laid out in a plain
// element instead, a password stood in the page's own DOM twice a second, and
// every MutationObserver on the document received the node that held it, a
// session recorder's included (2026-12-22). The page's rules do not reach into
// the root either, so a `div` rule cannot change the measurement.
//
// Ownership: this module lays the text out. textCaret.ts reads the caret from it.

const TEXT_PROPERTIES = [
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-stretch', 'font-variant', 'font-feature-settings',
  'font-variation-settings', 'font-kerning', 'font-optical-sizing', 'line-height', 'letter-spacing', 'word-spacing',
  'text-transform', 'text-indent', 'text-align', 'tab-size', 'text-rendering', 'direction', '-webkit-text-security',
  'overflow-wrap', 'word-break', 'hyphens',
] as const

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

/**
 * Calls `read` with `value` laid out as `element` lays its text out, in a
 * content box `width` CSS px wide. The box is gone when this returns.
 */
export function withFieldText<T>(element: HTMLElement, style: CSSStyleDeclaration, value: string, width: number, read: (box: HTMLElement) => T): T {
  const doc = element.ownerDocument
  const singleLine = element instanceof HTMLInputElement
  const box = doc.createElement('div')
  for (const property of TEXT_PROPERTIES) box.style.setProperty(property, style.getPropertyValue(property))
  box.style.whiteSpace = singleLine ? 'pre' : style.whiteSpace
  box.style.width = `${width}px`
  const isPassword = singleLine && element.type === 'password'
  // Firefox reports `none` for a password field that it masks all the same.
  const reportsMask = !/^(none)?$/.test(style.getPropertyValue('-webkit-text-security'))
  if (isPassword && !reportsMask) box.style.setProperty('-webkit-text-security', 'disc')
  const shown = isPassword ? passwordStandIn(value) : value
  // A last line with no character of its own has no box to read.
  box.textContent = shown === '' || shown.endsWith('\n') ? shown + ZERO_WIDTH_SPACE : shown
  const host = doc.createElement('div')
  host.style.cssText = 'all:initial!important;display:block!important;position:fixed!important;left:0!important;top:0!important;visibility:hidden!important'
  host.attachShadow({ mode: 'closed' }).append(box)
  doc.documentElement.append(host)
  try {
    return read(box)
  } finally {
    host.remove()
  }
}
