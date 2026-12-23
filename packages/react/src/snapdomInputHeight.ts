// Input height in a snapDOM capture — an `<input>` the page leaves at
// `height: auto` keeps `height: auto` in the clone.
//
// snapDOM writes each cloned element's computed height as a length, and
// Chrome places an input's value lower under an explicit height than under
// an auto one of the same size. Measured 2026-12-07, Chrome 159.0.8154.33, snapDOM
// 3.8.2: a 13 px input drew its value one CSS pixel lower with its height
// set than without it at line heights of 17, 19, 19.5 and 21 px, and in
// the same place at 16, 18 and 20 px and `normal`. Buttons, selects and textareas
// placed their text the same either way. On gpu-studio, whose flight note
// is 19.5 px, every snapDOM handoff differed from the page on about 550 px,
// Δ226, around the note's text.
//
// `computedStyleMap()` keeps the specified `auto` where getComputedStyle
// reports the used length, which is what tells the two apart. The clone keeps
// its box: the copied layout resolves `auto` to the same height under
// min-height and flex or grid stretch too (same probe). A browser without
// computedStyleMap, Firefox, keeps snapDOM's clone unchanged.
//
// Ownership: this module owns an input's height in the clone and never
// touches the live DOM. Inputs pair by ordinal: snapDOM adds nodes to the
// clone, so the two trees are not parallel, but it adds no input.

import type { SnapdomPlugin } from '@zumer/snapdom'

const inputsOf = (root: Element): Element[] =>
  [...(root.matches('input') ? [root] : []), ...root.querySelectorAll('input')]

/**
 * Give each cloned input whose live height is `auto` an `auto` height.
 * Returns the live inputs when the two trees hold different numbers of them,
 * since pairing them by ordinal would then resize the wrong field.
 */
export function restoreAutoInputHeights(root: Element, clone: Element): Element[] {
  const live = inputsOf(root)
  const first = live[0]
  if (!first || !('computedStyleMap' in first)) return []
  const copies = inputsOf(clone)
  if (copies.length !== live.length) return live
  for (const [index, field] of live.entries()) {
    const copy = copies[index]
    const heightIsAuto = String(field.computedStyleMap().get('height')) === 'auto'
    if (heightIsAuto && copy instanceof HTMLElement) copy.style.setProperty('height', 'auto', 'important')
  }
  return []
}

/**
 * The snapDOM plugin wrapper. `pure` because the same live tree gives the same
 * clone, which keeps snapDOM's repeat-capture memo.
 */
export function autoInputHeightPlugin(announce?: (code: string, message: string) => void): SnapdomPlugin {
  return {
    name: 'munari-auto-input-height',
    pure: true,
    afterClone(context) {
      const clone = context.clone
      if (!clone) return
      const unpaired = restoreAutoInputHeights(context.element, clone)
      if (unpaired.length > 0) announce?.(
        'munari-input-height-unpaired',
        `the capture holds a different number of inputs than the page's ${unpaired.length}, ` +
          'so their values may draw one pixel lower than on the page.',
      )
    },
  }
}
