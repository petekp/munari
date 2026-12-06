// Corner ramp — the device pixels a rounded edge inside a Surface antialiases
// on the page, the only pixels where gate:handoff-fidelity accepts a delta of
// one.
//
// The law: a pixel is on the ramp when its square comes within `reach` device
// px of a rounded corner's arc, so the page may paint it at partial coverage.
// The arc is the ellipse a measured edge box and its radii define, inside its
// corner's quadrant. `reach` is Chrome's measured antialiasing reach past the
// ideal arc (probe:arc-reach). The pixels come from that geometry, never from
// where the frames differ, so a wrong corner cannot widen its own exception
// (decisions.md #92).
//
// The fault it exists for: a rounded card drawn by the default material's
// code differed from the page by one shade on 56 antialiased edge pixels at
// device scale 1 and 40 at device scale 2, with no outer chrome (outer-chrome
// spike, 2026-12-05). scene/controls differed by one shade on 21 and 9 px
// through the real pipeline (gate:handoff-fidelity at fa0a85cf).
//
// holdMarker.ts measures the boxes in the page; compareFrames.mjs applies the
// exception. cornerRampMask runs in the page: it is serialized and reads no
// module scope.

/** A border box in viewport CSS px and its corner radii [x, y]: top left, top right, bottom right, bottom left. */
export interface RoundedBox {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly radii: readonly (readonly [number, number])[]
}

/** A rectangle of device pixels in a recorded image. */
export interface PixelArea {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * One byte per pixel of `area`, row by row: 1 where a rounded corner's arc
 * passes through the pixel or within `reach` device pixels of it, inside the
 * corner's quadrant. The band is measured between the ellipses grown and
 * shrunk by `reach`, which is exact for circular corners.
 */
export function cornerRampMask(boxes: readonly RoundedBox[], area: PixelArea, scaleX: number, scaleY: number, reach: number): Uint8Array {
  const mask = new Uint8Array(area.width * area.height)
  const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)
  for (const box of boxes) {
    box.radii.forEach(([rx, ry], corner) => {
      if (!(rx > 0 && ry > 0)) return
      const onRight = corner === 1 || corner === 2
      const onBottom = corner === 2 || corner === 3
      const radiusX = rx * scaleX
      const radiusY = ry * scaleY
      const cx = (onRight ? box.right - rx : box.left + rx) * scaleX
      const cy = (onBottom ? box.bottom - ry : box.top + ry) * scaleY
      const quadrant = {
        left: onRight ? cx : box.left * scaleX,
        right: onRight ? box.right * scaleX : cx,
        top: onBottom ? cy : box.top * scaleY,
        bottom: onBottom ? box.bottom * scaleY : cy,
      }
      const outerX = radiusX + reach
      const outerY = radiusY + reach
      const innerX = radiusX - reach
      const innerY = radiusY - reach
      const x0 = Math.max(area.left, Math.floor(quadrant.left))
      const x1 = Math.min(area.left + area.width, Math.ceil(quadrant.right))
      const y0 = Math.max(area.top, Math.floor(quadrant.top))
      const y1 = Math.min(area.top + area.height, Math.ceil(quadrant.bottom))
      for (let y = y0; y < y1; y++) {
        const top = Math.max(y, quadrant.top)
        const bottom = Math.min(y + 1, quadrant.bottom)
        if (top >= bottom) continue
        for (let x = x0; x < x1; x++) {
          const left = Math.max(x, quadrant.left)
          const right = Math.min(x + 1, quadrant.right)
          if (left >= right) continue
          const nearX = clamp(cx, left, right) - cx
          const nearY = clamp(cy, top, bottom) - cy
          const farX = Math.max(Math.abs(left - cx), Math.abs(right - cx))
          const farY = Math.max(Math.abs(top - cy), Math.abs(bottom - cy))
          const insideOuter = (nearX / outerX) ** 2 + (nearY / outerY) ** 2 < 1
          const outsideInner = innerX <= 0 || innerY <= 0 || (farX / innerX) ** 2 + (farY / innerY) ** 2 > 1
          if (insideOuter && outsideInner) mask[(y - area.top) * area.width + (x - area.left)] = 1
        }
      }
    })
  }
  return mask
}
