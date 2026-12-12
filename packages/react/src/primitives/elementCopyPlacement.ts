// Element copy placement — where the copy's root sits so its text lands on
// the device pixels the page's does.
//
// The box's offset from the device pixel above and left of it splits into a
// layout share and a transform share, because Chrome snaps the two
// differently. Sized by offsetWidth, the copy matched 1 of 15 hostile
// targets; drawn at the store's origin, 3; at the page's phase, 9
// (probe:element-capture, m2, 2026-12-12).
//
// Ownership: elementCopy.ts applies the placement to the copy's root.

import { untransformedBox } from './surface/untransformedBox'

// ── placement ────────────────────────────────────────────────────────────

export interface Placement {
  readonly size: readonly [number, number]
  /** The layout and transform shares of the box's offset from the device pixel, CSS px. */
  readonly layout: readonly [number, number]
  readonly transform: readonly [number, number]
}

const fraction = (value: number) => value - Math.floor(value)

/**
 * Translation of the element and its ancestors by their transforms, or null
 * when any of them turns, scales, skews or zooms: such an element has no
 * phase to match, and its rect is not its box.
 */
function translationOf(element: Element): readonly [number, number] | null {
  let x = 0
  let y = 0
  for (let node: Element | null = element; node; node = node.parentElement) {
    const css = getComputedStyle(node)
    const set = (value: string) => value !== '' && value !== 'none'
    if (set(css.rotate) || set(css.scale) || (css.zoom !== '' && css.zoom !== '1')) return null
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
  }
  return [x, y]
}

export function placementOf(element: HTMLElement, documentRoot: boolean): Placement {
  if (documentRoot) {
    return { size: [Math.max(element.clientWidth, element.scrollWidth), Math.max(element.clientHeight, element.scrollHeight)], layout: [0, 0], transform: [0, 0] }
  }
  const moved = translationOf(element)
  if (!moved) return { size: untransformedBox(element), layout: [0, 0], transform: [0, 0] }
  // Under translations alone the rect is the box, at layout's full precision.
  const rect = element.getBoundingClientRect()
  const dpr = devicePixelRatio
  const split = (edge: number, by: number) => {
    const byTransform = fraction(by * dpr)
    return [fraction(fraction(edge * dpr) - byTransform) / dpr, byTransform / dpr] as const
  }
  const [layoutX, transformX] = split(rect.left, moved[0])
  const [layoutY, transformY] = split(rect.top, moved[1])
  return { size: [rect.width, rect.height], layout: [layoutX, layoutY], transform: [transformX, transformY] }
}

/** Is `element`'s computed height `auto`? Unknown without Typed OM, where getComputedStyle answers the used height. */
export function autoHeight(element: Element): boolean {
  if (!('computedStyleMap' in element)) return false
  const height = element.computedStyleMap().get('height')
  return height instanceof CSSKeywordValue && height.value === 'auto'
}
