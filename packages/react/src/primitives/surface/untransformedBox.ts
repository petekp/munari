// Untransformed box — an element's border box as layout placed it, before
// any transform on it or its ancestors, read once or followed.
//
// A rect is the transformed box. A held Surface's content sits in a capture
// host that is projected onto the scene's plane, so its rect carries the
// projection's float error as well as any turn. Measured 2026-12-06 in
// headless Chrome: a form 183.5 px tall in a projected host read as 183.484,
// which cut the /gpu capture a row short and left its page slot 1/64 px short.
//
// Its own module because both bindings measure with it, and the host-space
// module keeps state that the /gpu entry does not need.

/**
 * The border box of `element`, untransformed, in CSS px.
 *
 * Both engines resolve `width` to the box `box-sizing` names, measured
 * 2026-09-13 on Chrome 151 and Safari 18.6 against a block whose specified
 * border-box width was 80.5px: both answered `80.5px`. An inline element has
 * no box of its own to resolve and answers `auto`; `offsetWidth` reports its
 * border box instead, rounded to whole px.
 */
export function untransformedBox(element: HTMLElement): [number, number] {
  const view = element.ownerDocument.defaultView
  const style = view?.getComputedStyle(element)
  if (!style) return [element.offsetWidth, element.offsetHeight]
  const px = (value: string) => Number.parseFloat(value) || 0
  const edges = style.boxSizing === 'border-box' ? 0 : 1
  const width = style.width.endsWith('px')
    ? px(style.width) + edges * (px(style.paddingLeft) + px(style.paddingRight) + px(style.borderLeftWidth) + px(style.borderRightWidth))
    : element.offsetWidth
  const height = style.height.endsWith('px')
    ? px(style.height) + edges * (px(style.paddingTop) + px(style.paddingBottom) + px(style.borderTopWidth) + px(style.borderBottomWidth))
    : element.offsetHeight
  return [width, height]
}

/**
 * Follow `el`'s untransformed border box. The first size comes from the
 * observer's initial entry, which Chrome delivers after layout and before
 * paint, so no size is read from a transformed rect.
 */
export function observeElementSize(
  el: HTMLElement,
  onResize: (w: number, h: number) => void,
): () => void {
  const ro = new ResizeObserver(([entry]) => {
    const box = entry?.borderBoxSize?.[0]
    if (box && box.inlineSize > 0 && box.blockSize > 0) onResize(box.inlineSize, box.blockSize)
  })
  ro.observe(el)
  return () => ro.disconnect()
}
