// Element copy placement — where the copy's root sits so its text lands on
// the device pixels the page's does.
//
// The box's offset from the device pixel above and left of it splits into a
// layout share and a transform share, because Chrome snaps the two
// differently. Sized by offsetWidth, the copy matched 1 of 15 hostile
// targets; drawn at the store's origin, 3; at the page's phase, 9
// (probe:element-capture, m2, 2026-12-12).
//
// A composited element that drops its sub-pixel offset paints its content
// at its layout position rounded to the nearest device pixel, so the phase
// the copy takes is that rounded one, not the layout's (platform.md #51). A
// form with will-change: transform a quarter CSS px off the grid drew its
// input text one device pixel apart from a copy at its layout phase at DPR 2
// (gate:handoff-fidelity, 2,870 px, 2026-12-12).
//
// Ownership: elementCopy.ts applies the placement to the copy's root.

import { containmentOf } from './containment'
import { untransformedBox } from './surface/untransformedBox'

// ── placement ────────────────────────────────────────────────────────────

export interface Placement {
  readonly size: readonly [number, number]
  /** The layout and transform shares of the box's offset from the device pixel, CSS px. */
  readonly layout: readonly [number, number]
  readonly transform: readonly [number, number]
  /** How far from its client rect the page paints the box, CSS px: nonzero where a layer rounds it to a device pixel. */
  readonly paintShift: readonly [number, number]
}

const fraction = (value: number) => value - Math.floor(value)

/**
 * Whether Chrome paints the element at its position rounded to a whole device
 * pixel, rather than carrying the fraction into its content: paint or
 * layout-and-style containment, `content-visibility: auto`, or `will-change`
 * of `transform`, `scale` or `rotate`. `will-change: translate` and `opacity` keep the fraction
 * (probe:layer-phase, platform.md #51).
 */
function dropsSubpixelOffset(css: CSSStyleDeclaration): boolean {
  // Neither applies to a box that is not atomic, and such a box has no rect of its own.
  if (css.display === 'contents' || css.display === 'inline') return false
  const contained = containmentOf(css)
  return contained.paint || (contained.layout && contained.style) || css.willChange.split(',').some(value => ['transform', 'scale', 'rotate'].includes(value.trim()))
}

const set = (value: string) => value !== '' && value !== 'none'

/** The translation an element's own transforms add, or null when it turns, scales, skews or zooms. */
function ownTranslation(css: CSSStyleDeclaration): readonly [number, number] | null {
  if (set(css.rotate) || set(css.scale) || (css.zoom !== '' && css.zoom !== '1')) return null
  let x = 0
  let y = 0
  if (set(css.transform)) {
    const matrix = new DOMMatrix(css.transform)
    if (!matrix.is2D || matrix.a !== 1 || matrix.b !== 0 || matrix.c !== 0 || matrix.d !== 1) return null
    x += matrix.e
    y += matrix.f
  }
  if (set(css.translate)) {
    const parts = css.translate.split(' ')
    if (parts.some(part => !part.endsWith('px'))) return null
    x += Number.parseFloat(parts[0] ?? '0')
    y += Number.parseFloat(parts[1] ?? '0')
  }
  return [x, y]
}

/**
 * The element's translation by its own and its ancestors' transforms, and
 * how far from its client rect the page paints its box, in device px; null
 * when any of them turns, scales, skews or zooms: such an element has no
 * phase to match, and its rect is not its box.
 *
 * Each element from the root down that drops its sub-pixel offset paints
 * at its position, already moved by those above it, rounded to the nearest
 * device pixel, a half up. Transforms apply after that rounding
 * (platform.md #46), so their translations are taken out first.
 */
function translationAndShift(element: Element, dpr: number): { moved: readonly [number, number]; shift: readonly [number, number] } | null {
  const chain: Element[] = []
  for (let node: Element | null = element; node; node = node.parentElement) chain.push(node)
  let movedX = 0
  let movedY = 0
  let x = 0
  let y = 0
  for (const node of chain.reverse()) {
    const css = getComputedStyle(node)
    const own = ownTranslation(css)
    if (!own) return null
    movedX += own[0]
    movedY += own[1]
    if (!dropsSubpixelOffset(css)) continue
    const rect = node.getBoundingClientRect()
    // Layout places boxes on 1/64 device px; snapping to it keeps a translation's float error from turning a half into 0.4999.
    const left = Math.round(((rect.left - movedX) * dpr + x) * 64) / 64
    const top = Math.round(((rect.top - movedY) * dpr + y) * 64) / 64
    x += Math.floor(left + 0.5) - left
    y += Math.floor(top + 0.5) - top
  }
  return { moved: [movedX, movedY], shift: [x, y] }
}

export function placementOf(element: HTMLElement, documentRoot: boolean): Placement {
  if (documentRoot) {
    return { size: [Math.max(element.clientWidth, element.scrollWidth), Math.max(element.clientHeight, element.scrollHeight)], layout: [0, 0], transform: [0, 0], paintShift: [0, 0] }
  }
  const dpr = devicePixelRatio
  const placed = translationAndShift(element, dpr)
  if (!placed) return { size: untransformedBox(element), layout: [0, 0], transform: [0, 0], paintShift: [0, 0] }
  const { moved, shift } = placed
  // Under translations alone the rect is the box, at layout's full precision.
  const rect = element.getBoundingClientRect()
  const split = (edge: number, by: number) => {
    const byTransform = fraction(by * dpr)
    return [fraction(fraction(edge) - byTransform) / dpr, byTransform / dpr] as const
  }
  const [layoutX, transformX] = split(rect.left * dpr + shift[0], moved[0])
  const [layoutY, transformY] = split(rect.top * dpr + shift[1], moved[1])
  return {
    size: [rect.width, rect.height], layout: [layoutX, layoutY], transform: [transformX, transformY],
    paintShift: [shift[0] / dpr, shift[1] / dpr],
  }
}

/** Is `element`'s computed height `auto`? Unknown without Typed OM, where getComputedStyle answers the used height. */
export function autoHeight(element: Element): boolean {
  if (!('computedStyleMap' in element)) return false
  const height = element.computedStyleMap().get('height')
  return height instanceof CSSKeywordValue && height.value === 'auto'
}
