// Shadow band — the canvas that carries the lamp's shadows down the scroller,
// and where it sits.
//
// The band spans several viewport heights so scrolling can move it before it
// is re-seated. It sits absolute inside the scroller, so its height is scroll
// range: a band past the content added an empty screen below it (1728 px of
// scroll for 864 px of page, measured 2026-12-15). LightLamp owns the canvas;
// this module owns its height and position.

// The shadow band spans this many viewport heights, and is re-seated once
// the viewport has used this fraction of the slack on either side.
const BAND_FACTOR = 2
const BAND_SLACK = 0.6

export function shadowBandHeight(viewHeight: number, contentBottom: number) {
  return Math.min(Math.ceil(viewHeight * BAND_FACTOR), Math.max(viewHeight, Math.ceil(contentBottom)))
}

// Keeps the band around the viewport, moving it only when the viewport
// nears an edge; returns the band's viewport rect.
export function seatShadowBand(box: HTMLDivElement, page: HTMLDivElement, innerRect: DOMRect, bandHeight: number): DOMRect {
  let rect = box.getBoundingClientRect()
  const viewHeight = page.clientHeight
  const viewport = page.getBoundingClientRect()
  const margin = Math.max(0, (bandHeight - viewHeight) / 2)
  const slack = margin * (1 - BAND_SLACK)
  if (rect.top > viewport.top - slack || rect.bottom < viewport.bottom + slack) {
    const currentTop = parseFloat(box.style.top) || 0
    const contentBottom = innerRect.bottom - rect.top + currentTop
    const top = Math.max(0, Math.min(currentTop + (viewport.top - margin - rect.top), Math.ceil(contentBottom) - bandHeight))
    if (top !== currentTop) {
      box.style.top = `${top}px`
      rect = box.getBoundingClientRect()
    }
  }
  return rect
}
