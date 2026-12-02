// The page field — each themed panel measured as a flat rectangle of colour,
// borders and inset edge, painted into the small CPU raster that lights the
// marble's reflection room.

export interface PaintField {
  x: number
  y: number
  width: number
  height: number
  color: string
  borders: readonly { width: number; color: string }[]
  inset: { width: number; color: string } | null
  swatch: string | null
}

export function measureField(element: HTMLElement, viewport: DOMRect, swatch: string | null): PaintField {
  const rect = element.getBoundingClientRect()
  const style = getComputedStyle(element)
  const shadowColor = style.boxShadow.match(/rgba?\([^)]+\)/)?.[0]
  const shadowNumbers = style.boxShadow.replace(shadowColor ?? '', '').match(/-?[\d.]+px/g)?.map(parseFloat)
  const inset = style.boxShadow.includes('inset') && shadowColor && shadowNumbers?.length === 4 &&
    shadowNumbers[0] === 0 && shadowNumbers[1] === 0 && shadowNumbers[2] === 0 && shadowNumbers[3] > 0
    ? { color: shadowColor, width: shadowNumbers[3] }
    : null
  return {
    x: rect.left - viewport.left,
    y: rect.top - viewport.top,
    width: rect.width,
    height: rect.height,
    color: style.backgroundColor,
    borders: [
      { width: parseFloat(style.borderTopWidth), color: style.borderTopColor },
      { width: parseFloat(style.borderRightWidth), color: style.borderRightColor },
      { width: parseFloat(style.borderBottomWidth), color: style.borderBottomColor },
      { width: parseFloat(style.borderLeftWidth), color: style.borderLeftColor },
    ],
    inset,
    swatch,
  }
}

export function paintField(ctx: CanvasRenderingContext2D, field: PaintField) {
  const { x, y, width, height } = field
  ctx.fillStyle = field.color
  ctx.fillRect(x, y, width, height)
  const strips = [
    [x, y, width, field.borders[0].width],
    [x + width - field.borders[1].width, y, field.borders[1].width, height],
    [x, y + height - field.borders[2].width, width, field.borders[2].width],
    [x, y, field.borders[3].width, height],
  ]
  strips.forEach((strip, index) => {
    ctx.fillStyle = field.borders[index].color
    ctx.fillRect(strip[0], strip[1], strip[2], strip[3])
  })
  if (field.inset) {
    const edge = field.inset.width
    ctx.fillStyle = field.inset.color
    ctx.fillRect(x, y, width, edge)
    ctx.fillRect(x, y + height - edge, width, edge)
    ctx.fillRect(x, y, edge, height)
    ctx.fillRect(x + width - edge, y, edge, height)
  }
}
