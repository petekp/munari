// Covered text — whether a box of the pressed element's own lies over its text.
//
// The law: a press on a box over text takes no place in that text. The box may be
// a `::before` or `::after` that enlarges a control's press area, or an empty
// element. Chrome and Safari then put the caret beside the text, and Firefox puts
// none for a `::before` or `::after`.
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

/** Whether `element` is an empty box taken out of the flow, so it can lie over text. */
export function isEmptyOverText(element: Element): boolean {
  return element.textContent?.trim() === '' && /^(absolute|fixed)$/.test(getComputedStyle(element).position)
}
