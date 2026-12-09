// Page ink — how far an element paints past its border box, the boxes
// Chrome's caret overlap layer can cover beside a focused text field, and the
// boxes of images drawn at a size other than their natural size.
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
// Chrome resamples an image drawn at a size other than its natural size, and
// rasterizes rotated or scaled content, once on the page and again in a
// capture, and the results differ on some pixels: images by one level, the
// rest by two. gate:handoff-fidelity accepts that on the images (decisions.md
// #100) and the content (#104) a case names. An image counts only where
// object-fit is cover or fill and its scale in device pixels is not 1; other
// content only where it or an
// ancestor rotates or scales. A bounding box is too wide for rotated content.
//
// Every rounded edge CSS paints inside an element is measured here for the
// corner ramps (cornerRamp.ts, #92): its border box, the inner edge of its
// border, both edges of its outline, and the edge of each unblurred outer
// shadow. A transform moves getBoundingClientRect off the box the computed
// radii describe; a translation keeps the shape, so only that is measured.
//
// Content that a running animation translates at a constant speed, linear in
// its timing and in each keyframe, can land a little off the pose the page
// showed. The library pauses and rewinds motion by document.timeline
// readings, which Chrome coarsens to 0.1 ms, so the pose can be off by the
// speed times 0.1 ms. gate:handoff-fidelity accepts the levels that offset can
// make on the content's ink box (decisions.md #101), swept one 60 Hz frame of
// travel each way along the motion, because the page frame compared can show
// the pose one frame from the one read at the change. On fixture/*/motion, a
// bar sliding at 205 CSS px/s, 8 of 32 handoffs failed by one or two levels on
// its two edge columns (2026-12-07, m2, Chrome 159). Content with any other
// animation, an eased one, a rotation or scale, or a translation in percent,
// gets no exception.
//
// Ownership: this module measures. holdMarker.ts records the boxes at each
// page frame and hold change and decides whether the field is in a holder; compareFrames.mjs
// applies the exceptions. installPageInk runs in the page: it is serialized
// and reads no module scope.

import type { RoundedBox } from './cornerRamp.ts'
import type { HoldRect } from './holdMarker.ts'

/** Content a linear translation moves: its ink box swept by one frame's travel, and its speed in CSS px per ms. */
export interface MovingBox extends HoldRect {
  readonly speed: number
}

export interface PageInk {
  readonly px: (value: string) => number
  /** How far the element's outline or outer box-shadow reaches past its border box, in CSS px. */
  readonly inkReach: (element: Element) => number
  /** The boxes the caret's overlap layer can cover; a field moved out of its holder keeps the boxes it had there. */
  readonly afterCaret: (inHolderOf: (field: Element) => boolean) => HoldRect[]
  /** Each outer box-shadow layer's x, y, blur and spread, in CSS px. */
  readonly shadowLayers: (shadow: string) => (readonly [number, number, number, number])[]
  /** The content boxes of the images the selectors match that draw at a size other than their natural size; an image moved out of its holder keeps the box it had there. */
  readonly scaled: (selectors: readonly string[], inHolderOf: (image: Element) => boolean) => HoldRect[]
  /** Whether the element and its ancestors are at most translated. */
  readonly untransformed: (element: Element) => boolean
  /** The border boxes of the elements the selectors match that draw rotated or scaled, measured while `held` says they hold or sit in a Surface holder; otherwise each keeps the box last measured. */
  readonly transformed: (selectors: readonly string[], held: (element: Element) => boolean) => HoldRect[]
  /** Every rounded edge CSS paints for the element; none when it is transformed beyond a translation. */
  readonly elementEdges: (element: Element) => RoundedBox[]
  /** Content a running linear translation moves; content moved out of its holder keeps the box it had there. */
  readonly moving: (inHolderOf: (element: Element) => boolean) => MovingBox[]
}

declare global {
  interface Window {
    __handoffPageInk?: PageInk
  }
}

export function installPageInk(): void {
  if (Object.hasOwn(window, '__handoffPageInk')) return
  const px = (value: string) => Number.parseFloat(value) || 0
  const shadowLayers = (shadow: string) => (shadow === 'none' ? [] : shadow.split(/,(?![^(]*\))/)).flatMap((layer) => {
    if (/\binset\b/.test(layer)) return []
    const [x = 0, y = 0, blur = 0, spread = 0] = layer.replace(/rgba?\([^)]*\)|#[0-9a-f]+|[a-z-]+\([^)]*\)/gi, '').match(/-?[\d.]+px/g)?.map(px) ?? []
    return [[x, y, blur, spread] as const]
  })
  const shadowReach = (shadow: string) =>
    Math.max(0, ...shadowLayers(shadow).map(([x, y, blur, spread]) => Math.max(Math.abs(x), Math.abs(y)) + 1.5 * blur + Math.max(spread, 0)))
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
  // Layout rounding, well under one device pixel across a 1280 px image.
  const SCALE_PRECISION = 1e-4
  const lastScaled = new WeakMap<Element, HoldRect | null>()
  const scaledBox = (image: Element): HoldRect | null => {
    if (!(image instanceof HTMLImageElement) || image.naturalWidth === 0 || image.naturalHeight === 0) return null
    const style = getComputedStyle(image)
    const rect = image.getBoundingClientRect()
    const box = {
      left: rect.left + px(style.borderLeftWidth) + px(style.paddingLeft),
      top: rect.top + px(style.borderTopWidth) + px(style.paddingTop),
      right: rect.right - px(style.borderRightWidth) - px(style.paddingRight),
      bottom: rect.bottom - px(style.borderBottomWidth) - px(style.paddingBottom),
    }
    const scales = [(box.right - box.left) / image.naturalWidth, (box.bottom - box.top) / image.naturalHeight]
    const drawn = style.objectFit === 'cover' ? Math.max(...scales) : style.objectFit === 'fill' ? Math.min(...scales) : Number.POSITIVE_INFINITY
    return Number.isFinite(drawn) && Math.abs(drawn * devicePixelRatio - 1) > SCALE_PRECISION ? box : null
  }
  const scaled = (selectors: readonly string[], inHolderOf: (image: Element) => boolean): HoldRect[] =>
    selectors.flatMap((selector) => [...document.querySelectorAll(selector)]).flatMap((image) => {
      if (inHolderOf(image)) lastScaled.set(image, scaledBox(image))
      const box = lastScaled.get(image)
      return box ? [box] : []
    })
  const untransformed = (element: Element) => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (style.scale !== 'none' || style.rotate !== 'none') return false
      if (style.transform === 'none') continue
      const matrix = new DOMMatrix(style.transform)
      const translationOnly = matrix.is2D && matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1
      if (!translationOnly) return false
    }
    return true
  }
  // A corner's radius grows or shrinks with its
  // edge's offset from the border box, as CSS draws it, except that the
  // spread rule's correction for radii smaller than the spread is left out.
  const cornerRadii = (style: CSSStyleDeclaration, width: number, height: number) => {
    const corners = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius]
      .map((value) => {
        const [x = '0', y = x] = value.split(' ')
        const length = (part: string, basis: number) => (part.endsWith('%') ? (px(part) / 100) * basis : px(part))
        return [length(x, width), length(y, height)] as const
      })
    // CSS shrinks every radius by one factor when adjacent radii overlap.
    const [tl = [0, 0], tr = [0, 0], br = [0, 0], bl = [0, 0]] = corners
    const factor = Math.min(1, width / (tl[0] + tr[0]), width / (bl[0] + br[0]), height / (tl[1] + bl[1]), height / (tr[1] + br[1]))
    return corners.map(([x, y]) => [x * factor, y * factor] as const)
  }
  const grown = (box: HoldRect, radii: readonly (readonly [number, number])[], by: number): RoundedBox => ({
    left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by,
    radii: radii.map(([x, y]) => (x > 0 && y > 0 ? [Math.max(x + by, 0), Math.max(y + by, 0)] as const : [0, 0] as const)),
  })
  type Radii = readonly (readonly [number, number])[]
  const innerBorderEdge = (style: CSSStyleDeclaration, box: HoldRect, radii: Radii): RoundedBox[] => {
    const top = px(style.borderTopWidth)
    const right = px(style.borderRightWidth)
    const bottom = px(style.borderBottomWidth)
    const left = px(style.borderLeftWidth)
    if (!(top || right || bottom || left)) return []
    const inset = [[left, top], [right, top], [right, bottom], [left, bottom]] as const
    return [{ left: box.left + left, top: box.top + top, right: box.right - right, bottom: box.bottom - bottom,
      radii: radii.map(([x, y], corner) => [Math.max(x - (inset[corner]?.[0] ?? 0), 0), Math.max(y - (inset[corner]?.[1] ?? 0), 0)] as const) }]
  }
  const outlineEdges = (style: CSSStyleDeclaration, box: HoldRect, radii: Radii): RoundedBox[] => {
    const width = style.outlineStyle === 'none' ? 0 : px(style.outlineWidth)
    if (width <= 0) return []
    const offset = px(style.outlineOffset)
    return [grown(box, radii, offset), grown(box, radii, offset + width)]
  }
  const shadowEdges = (style: CSSStyleDeclaration, box: HoldRect, radii: Radii): RoundedBox[] =>
    shadowLayers(style.boxShadow).flatMap(([x, y, blur, spread]) =>
      blur > 0 ? [] : [grown({ left: box.left + x, top: box.top + y, right: box.right + x, bottom: box.bottom + y }, radii, spread)])
  const elementEdges = (element: Element): RoundedBox[] => {
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return []
    const style = getComputedStyle(element)
    const radii = cornerRadii(style, rect.width, rect.height)
    if (!radii.some(([x, y]) => x > 0 && y > 0) || !untransformed(element)) return []
    const box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    return [grown(box, radii, 0), ...innerBorderEdge(style, box, radii), ...outlineEdges(style, box, radii), ...shadowEdges(style, box, radii)]
  }
  // One frame at 60 Hz, the rate the recorders capture at.
  const FRAME_MS = 1000 / 60
  const translationOf = (keyframe: ComputedKeyframe): readonly [number, number] | null => {
    const text = (value: ComputedKeyframe[string]) => (value === undefined || value === null ? null : String(value))
    const [transform, translate] = [text(keyframe.transform), text(keyframe.translate)]
    const css = transform ?? (translate === null || translate === 'none' ? translate : `translate(${translate.trim().split(/\s+/).slice(0, 2).join(',')})`)
    if (css === null) return null
    try {
      const matrix = new DOMMatrix(css)
      return matrix.is2D && matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1 ? [matrix.e, matrix.f] : null
    } catch {
      return null
    }
  }
  // The fastest the animation moves its target along x and y, in CSS px per ms.
  const velocityOf = (animation: Animation): readonly [number, number] | null => {
    const effect = animation.effect
    if (!(effect instanceof KeyframeEffect) || effect.getTiming().easing !== 'linear') return null
    const duration = Number(effect.getComputedTiming().duration)
    const keyframes = effect.getKeyframes()
    if (!(duration > 0) || keyframes.length < 2) return null
    let vx = 0
    let vy = 0
    for (const [index, to] of keyframes.entries()) {
      const from = keyframes[index - 1]
      if (!from) continue
      const [a, b] = [translationOf(from), translationOf(to)]
      if (!a || !b || from.easing !== 'linear') return null
      const span = (to.computedOffset - from.computedOffset) * duration
      const [dx, dy] = [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])]
      if (span <= 0 && (dx > 0 || dy > 0)) return null
      if (span > 0) [vx, vy] = [Math.max(vx, dx / span), Math.max(vy, dy / span)]
    }
    const rate = Math.abs(animation.playbackRate)
    return [vx * rate, vy * rate]
  }
  const movingBox = (target: Element, animations: readonly Animation[]): MovingBox | null => {
    let [vx, vy] = [0, 0]
    for (const animation of animations) {
      const velocity = velocityOf(animation)
      if (!velocity) return null
      ;[vx, vy] = [vx + velocity[0], vy + velocity[1]]
    }
    const rect = target.getBoundingClientRect()
    let box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    for (const element of [target, ...target.querySelectorAll('*')]) {
      const own = element.getBoundingClientRect()
      const reach = inkReach(element)
      box = { left: Math.min(box.left, own.left - reach), top: Math.min(box.top, own.top - reach),
        right: Math.max(box.right, own.right + reach), bottom: Math.max(box.bottom, own.bottom + reach) }
    }
    const [sweepX, sweepY] = [vx * FRAME_MS, vy * FRAME_MS]
    const speed = Math.hypot(vx, vy)
    return speed > 0 ? { left: box.left - sweepX, top: box.top - sweepY, right: box.right + sweepX, bottom: box.bottom + sweepY, speed } : null
  }
  const lastMoving = new WeakMap<Element, MovingBox | null>()
  const moving = (inHolderOf: (element: Element) => boolean): MovingBox[] => {
    const byTarget = new Map<Element, Animation[]>()
    // Absent under happy-dom, where holdMarker.test.ts runs.
    if (!('getAnimations' in document)) return []
    for (const animation of document.getAnimations()) {
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null
      if (target && /running|paused/.test(animation.playState)) byTarget.set(target, [...(byTarget.get(target) ?? []), animation])
    }
    return [...byTarget].flatMap(([target, animations]) => {
      if (inHolderOf(target)) lastMoving.set(target, movingBox(target, animations))
      const box = lastMoving.get(target)
      return box ? [box] : []
    })
  }
  const lastTransformed = new WeakMap<Element, HoldRect | null>()
  const transformed = (selectors: readonly string[], held: (element: Element) => boolean): HoldRect[] =>
    selectors.flatMap((selector) => [...document.querySelectorAll(selector)]).flatMap((element) => {
      if (held(element)) {
        const { left, top, right, bottom } = element.getBoundingClientRect()
        lastTransformed.set(element, untransformed(element) ? null : { left, top, right, bottom })
      }
      const box = lastTransformed.get(element)
      return box ? [box] : []
    })
  const ink: PageInk = { px, inkReach, afterCaret, shadowLayers, scaled, untransformed, transformed, elementEdges, moving }
  Object.defineProperty(window, '__handoffPageInk', { value: ink, configurable: true })
}
