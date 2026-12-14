// CSS containment — which kinds of containment a computed style applies,
// for every reader that asks what a box keeps inside it: counters (style),
// fixed boxes (layout or paint) and a layer's device-pixel rounding (paint).
//
// `contain: strict` is size, layout, paint and style; `content` is layout,
// paint and style. `content-visibility: auto` applies layout, paint and
// style, and `hidden` applies all four (CSS Containment 2). Three readers
// parsed `contain` apart and disagreed: one counted `content-visibility`
// toward style containment, one did not. Two readers of which box holds an
// element's fixed descendants disagreed the same way: the page clip counted
// `content-visibility: auto` and `preserve-3d`, the scroll movers did not.

export interface Containment {
  readonly layout: boolean
  readonly paint: boolean
  readonly style: boolean
}

export function containmentOf(css: CSSStyleDeclaration): Containment {
  const words = css.contain.split(' ')
  const all = words.includes('strict') || words.includes('content') || css.contentVisibility === 'auto' || css.contentVisibility === 'hidden'
  return {
    layout: all || words.includes('layout'),
    paint: all || words.includes('paint'),
    style: all || words.includes('style'),
  }
}

const set = (value: string) => value !== '' && value !== 'none'

/** Whether a box is the containing block of its fixed descendants (CSS Transforms 1 and 2, Filter Effects 1, Containment 2). */
export function holdsFixedBoxes(css: CSSStyleDeclaration): boolean {
  // Transforms and containment do not apply to a box that is not atomic.
  if (css.display === 'contents' || css.display === 'inline') return false
  const contained = containmentOf(css)
  return contained.layout || contained.paint || css.transformStyle === 'preserve-3d' ||
    [css.transform, css.translate, css.scale, css.rotate, css.perspective, css.filter, css.backdropFilter].some(set) ||
    /transform|perspective|filter/.test(css.willChange)
}
