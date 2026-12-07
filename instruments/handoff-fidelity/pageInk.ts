// Page ink — how far an element paints past its border box, and the boxes
// Chrome's caret overlap layer can cover beside a focused text field.
//
// The law: an element's ink reaches past its border box by its outline
// (width plus offset) or its farthest outer box-shadow, whichever is larger.
// A shadow's blur is a Gaussian whose standard deviation is half the blur
// radius (CSS Backgrounds 3), so its ink reaches three deviations, 1.5 times
// the radius, as surfaceChrome.ts sizes a capture's outer chrome.
// While a text field has focus, Chrome gives the caret its own compositor
// layer and paints the field's focus ring and the content after it into an
// overlap layer, whose antialiased edges can land one level apart from the
// same page unfocused (platform.md #42). gate:handoff-fidelity accepts that
// one level only on those boxes (decisions.md #93): the field's ring, and the
// ink box of every element after the field in tree order inside its nearest
// stacking context. Content inside a canvas is left out, since Chrome
// composites a canvas as its own layer, and so is a parked snapDOM host
// ([data-munari-parked], domTextureSource.ts), which stands far off screen.
//
// The fault: the first rule took every later element in the document, which
// on the fixture covered 167,960 px of a 168,000 px region at DPR 1, so the
// interior-shade fault passed every focus step (2026-12-06, m2, Chrome 159).
// Chrome's layer tree put the overlap layer inside the fixture form's own
// stacking context, which the canvas and the line below the Surface are not in.
//
// Ownership: this module measures. holdMarker.ts records the boxes at each
// hold change and decides whether the field is in a holder; compareFrames.mjs
// applies the exception. installPageInk runs in the page: it is serialized
// and reads no module scope.

import type { HoldRect } from './holdMarker.ts'

export interface PageInk {
  readonly px: (value: string) => number
  /** How far the element's outline or outer box-shadow reaches past its border box, in CSS px. */
  readonly inkReach: (element: Element) => number
  /** The boxes the caret's overlap layer can cover; a field moved out of its holder keeps the boxes it had there. */
  readonly afterCaret: (inHolderOf: (field: Element) => boolean) => HoldRect[]
}

declare global {
  interface Window {
    __handoffPageInk?: PageInk
  }
}

export function installPageInk(): void {
  if (Object.hasOwn(window, '__handoffPageInk')) return
  const px = (value: string) => Number.parseFloat(value) || 0
  const shadowReach = (shadow: string) => {
    if (shadow === 'none') return 0
    let reach = 0
    for (const layer of shadow.split(/,(?![^(]*\))/)) {
      if (/\binset\b/.test(layer)) continue
      const lengths = layer.replace(/rgba?\([^)]*\)|#[0-9a-f]+|[a-z-]+\([^)]*\)/gi, '').match(/-?[\d.]+px/g)?.map(px) ?? []
      const [x = 0, y = 0, blur = 0, spread = 0] = lengths
      reach = Math.max(reach, Math.max(Math.abs(x), Math.abs(y)) + 1.5 * blur + Math.max(spread, 0))
    }
    return reach
  }
  const inkReach = (element: Element) => {
    const style = getComputedStyle(element)
    const outline = style.outlineStyle === 'none' ? 0 : Math.max(px(style.outlineWidth) + px(style.outlineOffset), 0)
    return Math.max(outline, shadowReach(style.boxShadow))
  }
  const lastAfterCaret = new WeakMap<Element, { inHolder: boolean; boxes: HoldRect[] }>()
  const notText = ['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']
  const contextProperties = ['transform', 'translate', 'rotate', 'scale', 'filter', 'backdropFilter', 'perspective', 'clipPath', 'maskImage', 'offsetPath', 'viewTransitionName'] as const
  const opensStackingContext = (element: Element) => {
    const style = getComputedStyle(element)
    const parent = element.parentElement && getComputedStyle(element.parentElement).display
    const placed = style.position !== 'static' || /flex|grid/.test(parent ?? '')
    return (placed && style.zIndex !== 'auto') || /fixed|sticky/.test(style.position) || Number(style.opacity) < 1 ||
      contextProperties.some((property) => style[property] !== 'none') || style.isolation === 'isolate' ||
      style.mixBlendMode !== 'normal' || /paint|layout|strict|content/.test(style.contain) || /size/.test(style.containerType) ||
      /auto|hidden/.test(style.contentVisibility) || element.matches(':modal, :popover-open') ||
      /transform|translate|rotate|scale|opacity|filter|perspective|z-index|clip-path|mask|contain/.test(style.willChange)
  }
  const focusedTextField = () => {
    const field = document.activeElement
    const isText = field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && !notText.includes(field.type)) ||
      (field instanceof HTMLElement && field.isContentEditable)
    return isText ? field : null
  }
  const ringAround = (field: Element): HoldRect[] => {
    const own = field.getBoundingClientRect()
    const ring = inkReach(field)
    return ring === 0 ? [] : [
      { left: own.left - ring, top: own.top - ring, right: own.right + ring, bottom: own.top },
      { left: own.left - ring, top: own.bottom, right: own.right + ring, bottom: own.bottom + ring },
      { left: own.left - ring, top: own.top, right: own.left, bottom: own.bottom },
      { left: own.right, top: own.top, right: own.right + ring, bottom: own.bottom },
    ]
  }
  const afterCaret = (inHolderOf: (field: Element) => boolean): HoldRect[] => {
    const field = focusedTextField()
    if (!field) return []
    const inHolder = inHolderOf(field)
    const last = lastAfterCaret.get(field)
    if (last?.inHolder && !inHolder) return last.boxes
    const composited = 'canvas, [data-munari-parked]'
    if (field.closest(composited)) return []
    let context = field.parentElement ?? document.documentElement
    while (context !== document.documentElement && !opensStackingContext(context)) context = context.parentElement ?? document.documentElement
    const boxes = ringAround(field)
    for (const element of context.querySelectorAll('*')) {
      const follows = field.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING
      if (!follows || field.contains(element) || element.closest(composited)) continue
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      const reach = inkReach(element)
      boxes.push({ left: rect.left - reach, top: rect.top - reach, right: rect.right + reach, bottom: rect.bottom + reach })
    }
    lastAfterCaret.set(field, { inHolder, boxes })
    return boxes
  }
  const ink: PageInk = { px, inkReach, afterCaret }
  Object.defineProperty(window, '__handoffPageInk', { value: ink, configurable: true })
}
