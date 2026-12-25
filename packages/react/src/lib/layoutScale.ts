// Layout scale — how much an ancestor's transform scales an element, read as
// its client rect over its own laid-out border box.
//
// A content-box element's computed width leaves out its padding and border,
// while its client rect includes them. Dividing by the computed width alone
// read a container padded 10 px each side, 100 px wide and unscaled, as scaled
// 1.2 times, and root then shrank its canvas to 83 % (r2-followups, 2026-12-12).
//
// Chrome writes a computed width with six significant digits, which is off by up
// to 5e-6 of it. At a tolerance of 1e-6, 28 % of fractional canvas sizes at ratio
// 1.5 read as scaled and got a transform (m2, Chrome 159, 2026-12-25).

/** Wider than the rounding of a computed width, and 0.05 px over 5,000 px. */
const UNSCALED_TOLERANCE = 1e-5

/** Each axis's ratio of `rect` to `element`'s border box; 1 when it is within `UNSCALED_TOLERANCE` of 1 or cannot be read. */
export function layoutScale(element: Element, rect: { readonly width: number; readonly height: number }): readonly [number, number] {
  const style = getComputedStyle(element)
  const px = (value: string) => Number.parseFloat(value) || 0
  const contentBox = style.boxSizing !== 'border-box'
  const width = px(style.width) + (contentBox ? px(style.paddingLeft) + px(style.paddingRight) + px(style.borderLeftWidth) + px(style.borderRightWidth) : 0)
  const height = px(style.height) + (contentBox ? px(style.paddingTop) + px(style.paddingBottom) + px(style.borderTopWidth) + px(style.borderBottomWidth) : 0)
  if (width <= 0 || height <= 0 || rect.width <= 0 || rect.height <= 0) return [1, 1]
  const unscaled = (ratio: number) => (Math.abs(ratio - 1) < UNSCALED_TOLERANCE ? 1 : ratio)
  return [unscaled(rect.width / width), unscaled(rect.height / height)]
}
