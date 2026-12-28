// Touch allowance — the panning and zooming a relayed press's content lets the
// browser keep.
//
// The law: a touch that presses Surface content gets the touch-action that
// content declares, as the same touch on the page copy would. The browser
// decides touch-action at contact from the element it hit, and for a
// relayed Surface that element is the renderer canvas, `touch-action: auto`.
// On 15 Dec 2026, on an emulated iPhone, a Knobs dial drag gave one
// pointerdown, two pointermoves and a pointercancel: the browser took the
// drag as a page scroll, though the dial declared `touch-action: none`.
//
// Content's allowance is the intersection of `touch-action` along the chain
// from the pressed element to the source root, as the browser intersects it
// from the hit element up. A relay can only take behaviors away from the
// canvas's own touch-action, never add any, because it acts by cancelling
// touch events.
//
// Ownership: this module is the pure law plus the chain read, shared by the
// bindings in this package and exported from none of its entries. The
// binding listens for the touch events and decides with `touchMoveAllowed`.

/** One bit per behavior a touch-action value can allow. */
export const TOUCH_PAN_LEFT = 1
export const TOUCH_PAN_RIGHT = 2
export const TOUCH_PAN_UP = 4
export const TOUCH_PAN_DOWN = 8
export const TOUCH_PINCH_ZOOM = 16
export const TOUCH_DOUBLE_TAP_ZOOM = 32

const PAN_X = TOUCH_PAN_LEFT | TOUCH_PAN_RIGHT
const PAN_Y = TOUCH_PAN_UP | TOUCH_PAN_DOWN
const MANIPULATION = PAN_X | PAN_Y | TOUCH_PINCH_ZOOM
/** `touch-action: auto`, everything the browser may do. */
export const TOUCH_AUTO = MANIPULATION | TOUCH_DOUBLE_TAP_ZOOM

const KEYWORDS = new Map([
  ['auto', TOUCH_AUTO],
  ['none', 0],
  ['manipulation', MANIPULATION],
  ['pan-x', PAN_X],
  ['pan-left', TOUCH_PAN_LEFT],
  ['pan-right', TOUCH_PAN_RIGHT],
  ['pan-y', PAN_Y],
  ['pan-up', TOUCH_PAN_UP],
  ['pan-down', TOUCH_PAN_DOWN],
  ['pinch-zoom', TOUCH_PINCH_ZOOM],
])

/**
 * The behaviors one computed `touch-action` value allows. A value this law
 * does not know reads as `auto`, the value the browser falls back to for an
 * invalid declaration, so an unknown keyword never takes a scroll away.
 */
export function parseTouchAction(value: string): number {
  const words = value.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return TOUCH_AUTO
  let allowed = 0
  for (const word of words) {
    const bits = KEYWORDS.get(word)
    if (bits === undefined) return TOUCH_AUTO
    allowed |= bits
  }
  return allowed
}

// CSS Pointer Events: touch-action applies to every element except
// non-replaced inline elements, table rows, row groups, table columns and
// column groups. A value declared on one of those changes nothing.
const REPLACED_ELEMENTS = new Set(['IMG', 'VIDEO', 'CANVAS', 'IFRAME', 'EMBED', 'OBJECT', 'INPUT', 'TEXTAREA', 'SELECT'])
const TABLE_TRACK_DISPLAYS = new Set([
  'table-row',
  'table-row-group',
  'table-header-group',
  'table-footer-group',
  'table-column',
  'table-column-group',
])

function touchActionApplies(element: Element, display: string): boolean {
  if (TABLE_TRACK_DISPLAYS.has(display)) return false
  return display !== 'inline' || REPLACED_ELEMENTS.has(element.tagName)
}

const isVertical = ({ writingMode }: CSSStyleDeclaration) => /^(vertical|sideways)/.test(writingMode)

/** Whether a finger can drag `element` as a slider. Its computed `touch-action` says nothing of it. */
export function isDraggedSlider(element: Element): boolean {
  return element instanceof HTMLInputElement && element.type === 'range' && !element.matches(':disabled')
}

/**
 * Whether `element` itself forbids a pan or a pinch. `touch-action` does not
 * inherit, so content restricts touch only if one of its elements does.
 */
export function restrictsTouch(element: Element): boolean {
  const style = getComputedStyle(element)
  const allowed = parseTouchAction(style.touchAction)
  return (allowed & MANIPULATION) !== MANIPULATION && touchActionApplies(element, style.display)
}

/** The allowance of a press on `target`, intersected up to `root`. */
export function touchAllowanceOf(root: Element, target: Element): number {
  let allowed = TOUCH_AUTO
  for (let element: Element | null = target; element; element = element === root ? null : element.parentElement) {
    const style = getComputedStyle(element)
    if (touchActionApplies(element, style.display)) allowed &= parseTouchAction(style.touchAction)
    // The browser itself gives a slider the drag along it.
    if (isDraggedSlider(element)) allowed &= (isVertical(style) ? PAN_X : PAN_Y) | TOUCH_PINCH_ZOOM
  }
  return allowed
}

const EVERY_PAN = TOUCH_PAN_LEFT | TOUCH_PAN_RIGHT | TOUCH_PAN_UP | TOUCH_PAN_DOWN

// Half of Android's touch slop (ViewConfiguration TOUCH_SLOP, 8 dp), which
// Chrome on Android uses before it starts a scroll, so the direction is known
// while the browser still waits on the first move (decisions.md #131).
const DIRECTION_SLOP_PX = 4

/**
 * May the browser keep a touch move as its own gesture? `dx`/`dy` is the
 * finger's travel since the press, in CSS px; `touches` counts fingers down.
 *
 * Two or more fingers are a pinch. One finger pans along the axis it moved
 * furthest on, and a move along the diagonal pans if either axis may. The
 * direction names follow the specification: `pan-up` is a scroll up, which
 * the finger starts by moving down. `null` means the move has no direction
 * yet and decides nothing.
 */
export function touchMoveAllowed(allowed: number, dx: number, dy: number, touches: number): boolean | null {
  if (touches >= 2) return (allowed & TOUCH_PINCH_ZOOM) !== 0
  const pans = allowed & EVERY_PAN
  if (pans === 0) return false
  if (pans === EVERY_PAN) return true
  if (Math.hypot(dx, dy) < DIRECTION_SLOP_PX) return null
  const horizontal = dx > 0 ? TOUCH_PAN_LEFT : TOUCH_PAN_RIGHT
  const vertical = dy > 0 ? TOUCH_PAN_UP : TOUCH_PAN_DOWN
  const travel = Math.abs(dx) - Math.abs(dy)
  const direction = travel > 0 ? horizontal : travel < 0 ? vertical : horizontal | vertical
  return (allowed & direction) !== 0
}
