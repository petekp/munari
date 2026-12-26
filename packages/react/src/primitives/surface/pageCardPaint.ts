// Page card paint — what a card on the page paints, as rounded boxes.
//
// The law: a card is what it paints, not its page slot. The slot is often
// wider than the card, has square corners, or holds two cards. So the read
// goes in from the slot to the outermost opaque box of each branch, with the
// opacity and the overflow clips of everything around it. It enters nothing
// inside an opaque box, so a spinner in a card is never read or watched.
//
// Approximate: a background image, picture or canvas counts as filling its
// box, a turned box reads as its bounds, an oval corner as a round one, and a
// clip as its square box. Text on no background paints nothing here.
//
// Ownership: pageCardCuts.ts starts and ends each pass; this module reads.

import { PARKED_HOST_ATTRIBUTE, resolveRadii, type LandingRect } from '@munari/core'
import { layoutScale } from '../../lib/layoutScale'
import { SURFACE_ELEMENT_ATTRIBUTE, surfaceElementOf } from './surfaceElementParts'

export interface PaintedBox {
  readonly element: Element
  /** Client CSS px. */
  readonly rect: LandingRect
  /** Top left, top right, bottom right, bottom left, client CSS px. */
  readonly radii: readonly [number, number, number, number]
  /** What overflow leaves visible, client CSS px. */
  readonly clip: LandingRect
  readonly alpha: number
}

/** An element as one pass read it. */
export interface ElementReading {
  readonly style: CSSStyleDeclaration
  /** Its own opacity times that of everything around it. */
  readonly opacity: number
  readonly around: Clipping
  readonly within: Clipping
  /** The clipping a child with `position: absolute` gets. */
  readonly withinPositioned: Clipping
  /** The pass read its children too. */
  descended: boolean
  /** The pass read what it paints, and not only what it does to the elements inside it. */
  isPainted: boolean
  /** `lookOf` at the time of the pass. */
  look: string
}

interface OwnPaint {
  /** The element's own box, if it paints one. */
  readonly box: PaintedBox | null
  /** Nothing inside the element can add to it. */
  readonly isOpaque: boolean
}

interface Clipping { readonly rect: LandingRect; readonly by: Element | null }

// Farther than any page scrolls, and exact in the float32 the shaders read.
const OPEN: Clipping = { rect: { left: -1e6, top: -1e6, right: 1e6, bottom: 1e6 }, by: null }
/** Elements read in one card, outermost first. A card that has shown no opaque box by then keeps what was found. */
const MOST_ELEMENTS = 64
const REPLACED = new Set(['IMG', 'VIDEO', 'CANVAS'])

const AROUND_LOOK = ['opacity', 'display', 'position', 'overflowX', 'overflowY'] as const
const PAINTED_LOOK = [
  'visibility', 'backgroundColor', 'backgroundImage', 'backgroundClip',
  'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius',
] as const

/** The styles a cut depends on, as they are now: a computed style is live. */
export function lookOf({ style, isPainted }: Pick<ElementReading, 'style' | 'isPainted'>): string {
  const around = AROUND_LOOK.map((property) => style[property]).join()
  return isPainted ? `${around},${PAINTED_LOOK.map((property) => style[property]).join()}` : around
}

const px = (value: string) => Number.parseFloat(value) || 0

function innerClip(element: Element, style: CSSStyleDeclaration, outer: Clipping): Clipping {
  const clipsX = style.overflowX !== 'visible', clipsY = style.overflowY !== 'visible'
  const ignoresOverflow = style.display === 'inline' || style.display === 'contents'
  // The viewport takes the overflow of these two.
  const isPageRoot = element === element.ownerDocument.documentElement || element === element.ownerDocument.body
  if (!(clipsX || clipsY) || ignoresOverflow || isPageRoot) return outer
  const box = element.getBoundingClientRect()
  const [scaleX, scaleY] = layoutScale(element, box)
  const { rect } = outer
  return {
    by: element,
    rect: {
      left: clipsX ? Math.max(rect.left, box.left + px(style.borderLeftWidth) * scaleX) : rect.left,
      right: clipsX ? Math.min(rect.right, box.right - px(style.borderRightWidth) * scaleX) : rect.right,
      top: clipsY ? Math.max(rect.top, box.top + px(style.borderTopWidth) * scaleY) : rect.top,
      bottom: clipsY ? Math.min(rect.bottom, box.bottom - px(style.borderBottomWidth) * scaleY) : rect.bottom,
    },
  }
}

function backgroundAlpha(element: Element, style: CSSStyleDeclaration): number {
  if (REPLACED.has(element.tagName)) return 1
  if (style.backgroundClip === 'text') return 0
  if (style.backgroundImage !== 'none' && style.backgroundImage !== '') return 1
  // Computed colors read `rgba(r, g, b, a)` or `oklch(l c h / a)`, and leave the alpha out when it is 1.
  const alpha = /^rgba\(.*,\s*([\d.e-]+)\)$|\/\s*([\d.e-]+)\)$/.exec(style.backgroundColor)
  if (alpha) return Number(alpha[1] ?? alpha[2])
  return style.backgroundColor === 'transparent' || style.backgroundColor === '' ? 0 : 1
}

/** One read of the page, so everything asked in a pass costs one read of each element. */
export function createPaintPass() {
  const readings = new Map<Element, ElementReading>()
  const painted = new Map<HTMLElement, readonly PaintedBox[]>()

  const read = (element: Element): ElementReading => {
    const known = readings.get(element)
    if (known) return known
    const parent = element.parentElement ? read(element.parentElement) : null
    const style = getComputedStyle(element)
    let around = parent?.within ?? OPEN
    if (style.position === 'fixed') around = OPEN
    else if (style.position === 'absolute') around = parent?.withinPositioned ?? OPEN
    const within = innerClip(element, style, around)
    const isPositioned = (style.position !== 'static' && style.position !== '') || (style.transform !== 'none' && style.transform !== '')
    const reading: ElementReading = {
      style,
      opacity: (parent?.opacity ?? 1) * (style.opacity === '' ? 1 : Number(style.opacity)),
      around,
      within,
      withinPositioned: isPositioned ? within : (parent?.withinPositioned ?? OPEN),
      descended: false,
      isPainted: false,
      look: lookOf({ style, isPainted: false }),
    }
    readings.set(element, reading)
    return reading
  }

  const own = (element: Element): OwnPaint => {
    const reading = read(element)
    const { style, opacity, around } = reading
    if (!reading.isPainted) {
      reading.isPainted = true
      reading.look = lookOf(reading)
    }
    const background = style.visibility === 'visible' || style.visibility === '' ? backgroundAlpha(element, style) : 0
    const alpha = background * opacity
    if (alpha <= 0) return { box: null, isOpaque: opacity <= 0 }
    const rect = element.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return { box: null, isOpaque: false }
    const corners: [string, string, string, string] = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius]
    let radii: PaintedBox['radii'] = [0, 0, 0, 0]
    if (corners.some((corner) => px(corner) > 0)) {
      const [scaleX, scaleY] = layoutScale(element, rect)
      const scale = Math.min(scaleX, scaleY)
      const [topLeft, topRight, bottomRight, bottomLeft] = resolveRadii(corners, rect.width / scaleX, rect.height / scaleY)
      radii = [topLeft * scale, topRight * scale, bottomRight * scale, bottomLeft * scale]
    }
    return { box: { element, rect, radii, clip: around.rect, alpha }, isOpaque: background >= 1 }
  }

  return {
    read,
    /** Every element read so far, with everything around it. */
    readings: readings satisfies ReadonlyMap<Element, ElementReading>,
    paintedBy(card: HTMLElement): readonly PaintedBox[] {
      const known = painted.get(card)
      if (known) return known
      const boxes: PaintedBox[] = []
      // A developer's page class lands on the element around the slot, whose other child parks the capture.
      const around = surfaceElementOf(card)
      const outer = around && own(around)
      if (outer?.box) boxes.push(outer.box)
      const queue: Element[] = outer?.isOpaque ? [] : [card]
      for (let i = 0; i < queue.length && i < MOST_ELEMENTS; i++) {
        const element = queue[i]
        if (!element) break
        const { box, isOpaque } = own(element)
        if (box) boxes.push(box)
        if (isOpaque) continue
        read(element).descended = true
        for (const child of element.children) {
          // A Surface inside this card is a card of its own.
          if (!child.hasAttribute(SURFACE_ELEMENT_ATTRIBUTE) && !child.hasAttribute(PARKED_HOST_ATTRIBUTE)) queue.push(child)
        }
      }
      painted.set(card, boxes)
      return boxes
    },
  }
}

export type PaintPass = ReturnType<typeof createPaintPass>
