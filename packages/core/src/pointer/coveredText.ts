// Covered text — whether a box of the pressed element's own lies over its text.
//
// The law: a press on a box over text takes no place in that text. The box may be
// a `::before` or `::after` that enlarges a control's press area, or an empty
// element or picture. Chrome and Safari then put the caret beside the text, and
// Firefox puts none for a `::before` or `::after`.
//
// The fault: the relay read the text's own boxes only. A mouse drag from the label of
// a checkbox in Genie, whose `::before` covers it, selected the label's text in the
// scene and nothing on the page (Chrome 159, 2026-12-29).
//
// Ownership: textPlacement.ts asks, once it knows the element under the pointer.

/** Properties that place an element's absolutely positioned boxes in it, whatever its `position`. */
const PLACING = ['transform', 'translate', 'rotate', 'scale', 'perspective', 'filter', 'backdrop-filter']

/** The element whose padding box `element`'s absolutely positioned boxes are placed in. */
function placedIn(element: HTMLElement): Element | null {
  const style = getComputedStyle(element)
  const placesOwn =
    style.position !== 'static' ||
    PLACING.some((name) => !/^(none)?$/.test(style.getPropertyValue(name))) ||
    /transform|filter|paint|layout|strict|content/.test(style.willChange + style.contain)
  return placesOwn ? element : element.offsetParent
}

function covers(element: HTMLElement, pseudo: '::before' | '::after', x: number, y: number): boolean {
  const style = getComputedStyle(element, pseudo)
  const isDrawn = style.content !== 'none' && style.content !== 'normal' && style.display !== 'none' && style.visibility === 'visible'
  const isOverText = style.position === 'absolute' && !(Number.parseInt(style.zIndex, 10) < 0)
  if (!isDrawn || !isOverText || style.pointerEvents === 'none') return false
  const place = placedIn(element)
  if (!(place instanceof HTMLElement)) return false

  const px = (...values: string[]) => values.reduce((sum, value) => sum + (Number.parseFloat(value) || 0), 0)
  const { left, top, width } = place.getBoundingClientRect()
  const scale = width / place.offsetWidth || 1
  let inX = (x - left) / scale - place.clientLeft + place.scrollLeft - px(style.left, style.marginLeft)
  let inY = (y - top) / scale - place.clientTop + place.scrollTop - px(style.top, style.marginTop)
  if (style.transform !== 'none') {
    const [originX = 0, originY = 0] = style.transformOrigin.split(' ').map(Number.parseFloat)
    const moved = new DOMMatrix(style.transform).inverse().transformPoint({ x: inX - originX, y: inY - originY })
    inX = moved.x + originX
    inY = moved.y + originY
  }
  const hasBorderSize = style.boxSizing === 'border-box'
  const boxWidth = hasBorderSize ? px(style.width) : px(style.width, style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth)
  const boxHeight = hasBorderSize ? px(style.height) : px(style.height, style.paddingTop, style.paddingBottom, style.borderTopWidth, style.borderBottomWidth)
  return inX >= 0 && inX < boxWidth && inY >= 0 && inY < boxHeight
}

/** The box `element` generates over its text at a client point. `::after` lies over `::before`. */
export function generatedBoxAt(element: Element, x: number, y: number): '::before' | '::after' | null {
  if (!(element instanceof HTMLElement)) return null
  if (covers(element, '::after', x, y)) return '::after'
  return covers(element, '::before', x, y) ? '::before' : null
}

const PICTURES = 'img, svg, canvas, video'

/** Whether `element` is a box with no text of its own, taken out of the flow, so it can lie over text. */
export function isEmptyOverText(element: Element): boolean {
  // An `svg` can hold a `title`, which is no text on the page.
  const hasNoText = element.matches(PICTURES) || element.textContent?.trim() === ''
  return hasNoText && /^(absolute|fixed)$/.test(getComputedStyle(element).position)
}

/**
 * The place at a client point in a box with no text: beside a picture, never in
 * one. A picture other than an `img` takes the end of the text it follows, or
 * else the start of the text it precedes.
 */
export function placeInEmpty(element: Element, x: number, y: number): readonly [node: Node, offset: number] {
  const isPicture = element.matches(PICTURES)
  const parent = (isPicture && element.parentElement) || element
  const isPast = (picture: Element) => {
    const { left, right, top, bottom } = picture.getBoundingClientRect()
    return y >= bottom || (y >= top && x > (left + right) / 2)
  }
  const { previousSibling: before, nextSibling: after } = element
  const followsText = !element.matches('img')
  if (isPicture && followsText && before instanceof Text) return [before, before.length]
  if (isPicture && followsText && after instanceof Text) return [after, 0]
  const nodes = [...parent.childNodes]
  if (isPicture) return [parent, nodes.indexOf(element) + (isPast(element) ? 1 : 0)]
  const lastPast = nodes.filter((node) => node instanceof Element && isPast(node)).at(-1)
  return [parent, lastPast ? nodes.indexOf(lastPast) + 1 : 0]
}
