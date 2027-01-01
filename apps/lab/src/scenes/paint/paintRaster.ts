// Paint raster engine — pure ImageData / pixel algorithms powering MS Paint's
// classic tools: Bresenham lines, 12 brush heads, normal & Color Eraser,
// airbrush spray, scanline flood fill, cubic Bézier Curve tool, rectangular and
// free-form lasso selections (opaque & transparent), flip/rotate/stretch/skew,
// invert colors, and flattening Munari shapes back onto the 2D canvas.
//
// The law: all pixel tools mutate `ImageData` deterministically in integer
// document coordinates with zero anti-aliasing halo on pencil/fill/eraser so
// classic pixel art and flood fills behave identically to Windows 95 MS Paint.
//
// Ownership: this module owns pure pixel operations; `PaintStage.tsx` owns the
// live canvas element and uploads dirty bytes to WebGPU via `createGpuDataTexture`.

import type { BrushHeadId, Point2D, SelectionBuffer } from './paintTypes'
import { BRUSH_HEADS } from './paintTypes'

export interface Rgba {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly a: number
}

export function hexToRgba(hex: string): Rgba {
  const clean = hex.trim().replace(/^#/, '')
  if (clean.length === 3) {
    const r = Number.parseInt(clean[0]! + clean[0]!, 16)
    const g = Number.parseInt(clean[1]! + clean[1]!, 16)
    const b = Number.parseInt(clean[2]! + clean[2]!, 16)
    return { r: Number.isFinite(r) ? r : 0, g: Number.isFinite(g) ? g : 0, b: Number.isFinite(b) ? b : 0, a: 255 }
  }
  const n = Number.parseInt(clean.slice(0, 6), 16)
  if (!Number.isFinite(n)) return { r: 0, g: 0, b: 0, a: 255 }
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 255 }
}

export function rgbaToHex(r: number, g: number, b: number): string {
  const to2 = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return `#${to2(r)}${to2(g)}${to2(b)}`
}

export function samplePixelHex(data: Uint8ClampedArray, width: number, height: number, x: number, y: number): string | null {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  if (ix < 0 || iy < 0 || ix >= width || iy >= height) return null
  const idx = (iy * width + ix) * 4
  return rgbaToHex(data[idx] ?? 255, data[idx + 1] ?? 255, data[idx + 2] ?? 255)
}

function setPixel(data: Uint8ClampedArray, width: number, height: number, x: number, y: number, c: Rgba): void {
  if (x < 0 || y < 0 || x >= width || y >= height) return
  const idx = (y * width + x) * 4
  data[idx] = c.r
  data[idx + 1] = c.g
  data[idx + 2] = c.b
  data[idx + 3] = c.a
}

function colorsMatch(data: Uint8ClampedArray, idx: number, target: Rgba): boolean {
  return data[idx] === target.r
    && data[idx + 1] === target.g
    && data[idx + 2] === target.b
    && data[idx + 3] === target.a
}

function stampDisc(data: Uint8ClampedArray, width: number, height: number, cx: number, cy: number, size: number, c: Rgba): void {
  if (size <= 1) {
    setPixel(data, width, height, cx, cy, c)
    return
  }
  const r = (size - 1) * 0.5
  const r2 = r * r + 0.35
  const x0 = Math.floor(cx - r)
  const x1 = Math.ceil(cx + r)
  const y0 = Math.floor(cy - r)
  const y1 = Math.ceil(cy + r)
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const dx = x - cx
      const dy = y - cy
      if (dx * dx + dy * dy <= r2) setPixel(data, width, height, x, y, c)
    }
  }
}

function stampSquare(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  size: number,
  c: Rgba,
  replaceFg?: Rgba,
): void {
  const half = Math.floor(size / 2)
  const startX = cx - half
  const startY = cy - half
  for (let dy = 0; dy < size; dy += 1) {
    const py = startY + dy
    if (py < 0 || py >= height) continue
    for (let dx = 0; dx < size; dx += 1) {
      const px = startX + dx
      if (px < 0 || px >= width) continue
      const idx = (py * width + px) * 4
      if (!replaceFg || colorsMatch(data, idx, replaceFg)) {
        data[idx] = c.r
        data[idx + 1] = c.g
        data[idx + 2] = c.b
        data[idx + 3] = c.a
      }
    }
  }
}

function stampSlash(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  size: number,
  direction: 1 | -1,
  c: Rgba,
): void {
  const half = Math.floor(size / 2)
  for (let i = -half; i <= half; i += 1) {
    setPixel(data, width, height, cx + i, cy + i * direction, c)
    if (size >= 6) setPixel(data, width, height, cx + i + 1, cy + i * direction, c)
  }
}

function walkBresenham(x0: number, y0: number, x1: number, y1: number, visit: (x: number, y: number) => void): void {
  let ix0 = Math.round(x0)
  let iy0 = Math.round(y0)
  const ix1 = Math.round(x1)
  const iy1 = Math.round(y1)
  const dx = Math.abs(ix1 - ix0)
  const dy = Math.abs(iy1 - iy0)
  const sx = ix0 < ix1 ? 1 : -1
  const sy = iy0 < iy1 ? 1 : -1
  let err = dx - dy

  while (true) {
    visit(ix0, iy0)
    if (ix0 === ix1 && iy0 === iy1) break
    const e2 = 2 * err
    if (e2 > -dy) {
      err -= dy
      ix0 += sx
    }
    if (e2 < dx) {
      err += dx
      iy0 += sy
    }
  }
}

export function drawBresenhamLine(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  colorHex: string,
  lineWidth = 1,
): void {
  const color = hexToRgba(colorHex)
  const w = Math.max(1, Math.round(lineWidth))
  walkBresenham(x0, y0, x1, y1, (x, y) => {
    stampDisc(data, width, height, x, y, w, color)
  })
}

export function stampBrushLine(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  headId: BrushHeadId,
  colorHex: string,
): void {
  const head = BRUSH_HEADS.find((h) => h.id === headId) ?? BRUSH_HEADS[1]!
  const color = hexToRgba(colorHex)
  walkBresenham(x0, y0, x1, y1, (x, y) => {
    if (head.kind === 'round') stampDisc(data, width, height, x, y, head.size, color)
    else if (head.kind === 'square') stampSquare(data, width, height, x, y, head.size, color)
    else if (head.kind === 'slash') stampSlash(data, width, height, x, y, head.size, -1, color)
    else stampSlash(data, width, height, x, y, head.size, 1, color)
  })
}

export function eraseLine(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  size: number,
  bgColorHex: string,
  colorReplaceFgHex?: string,
): void {
  const bg = hexToRgba(bgColorHex)
  const fg = colorReplaceFgHex ? hexToRgba(colorReplaceFgHex) : undefined
  const s = Math.max(2, Math.round(size))
  walkBresenham(x0, y0, x1, y1, (x, y) => {
    stampSquare(data, width, height, x, y, s, bg, fg)
  })
}

export function sprayAirbrush(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  colorHex: string,
  density = 24,
  rng: () => number = Math.random,
): void {
  const color = hexToRgba(colorHex)
  const ix = Math.round(cx)
  const iy = Math.round(cy)
  for (let i = 0; i < density; i += 1) {
    const angle = rng() * Math.PI * 2
    const dist = Math.sqrt(rng()) * radius
    setPixel(
      data,
      width,
      height,
      Math.round(ix + Math.cos(angle) * dist),
      Math.round(iy + Math.sin(angle) * dist),
      color,
    )
  }
}

function pushRowSpans(
  data: Uint8ClampedArray,
  width: number,
  row: number,
  left: number,
  right: number,
  target: Rgba,
  stack: number[],
): void {
  let open = false
  for (let px = left; px <= right; px += 1) {
    const match = colorsMatch(data, (row * width + px) * 4, target)
    if (match && !open) {
      stack.push(px, row)
      open = true
    } else if (!match) {
      open = false
    }
  }
}

/** Iterative scanline flood fill over a pixel buffer (safe on large canvases). */
export function floodFill(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  startY: number,
  fillHex: string,
): boolean {
  const sx = Math.floor(startX)
  const sy = Math.floor(startY)
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return false

  const sIdx = (sy * width + sx) * 4
  const target: Rgba = { r: data[sIdx] ?? 0, g: data[sIdx + 1] ?? 0, b: data[sIdx + 2] ?? 0, a: data[sIdx + 3] ?? 255 }
  const fill = hexToRgba(fillHex)
  if (colorsMatch(new Uint8ClampedArray([fill.r, fill.g, fill.b, fill.a]), 0, target)) return false

  const stack: number[] = [sx, sy]
  while (stack.length > 0) {
    const y = stack.pop()!
    const x = stack.pop()!
    let left = x
    while (left >= 0 && colorsMatch(data, (y * width + left) * 4, target)) left -= 1
    left += 1
    let right = x
    while (right < width && colorsMatch(data, (y * width + right) * 4, target)) right += 1
    right -= 1

    for (let px = left; px <= right; px += 1) {
      setPixel(data, width, height, px, y, fill)
    }
    if (y > 0) pushRowSpans(data, width, y - 1, left, right, target, stack)
    if (y < height - 1) pushRowSpans(data, width, y + 1, left, right, target, stack)
  }
  return true
}

export function drawCubicBezier(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  colorHex: string,
  lineWidth = 1,
): void {
  const approxLen = Math.hypot(p1.x - p0.x, p1.y - p0.y)
    + Math.hypot(p2.x - p1.x, p2.y - p1.y)
    + Math.hypot(p3.x - p2.x, p3.y - p2.y)
  const steps = Math.max(16, Math.min(240, Math.ceil(approxLen / 2)))
  let prev = p0
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps
    const mt = 1 - t
    const x = mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x
    const y = mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y
    const next = { x, y }
    drawBresenhamLine(data, width, height, prev.x, prev.y, next.x, next.y, colorHex, lineWidth)
    prev = next
  }
}

export function extractRectSelection(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  bgColorHex: string,
  transparent: boolean,
  clearSource: boolean,
): SelectionBuffer | null {
  const x0 = Math.max(0, Math.round(rx))
  const y0 = Math.max(0, Math.round(ry))
  const x1 = Math.min(width, Math.round(rx + rw))
  const y1 = Math.min(height, Math.round(ry + rh))
  const sw = x1 - x0
  const sh = y1 - y0
  if (sw < 1 || sh < 1) return null

  const pixels = new Uint8ClampedArray(sw * sh * 4)
  const bg = hexToRgba(bgColorHex)
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      const srcIdx = ((y0 + y) * width + (x0 + x)) * 4
      const dstIdx = (y * sw + x) * 4
      pixels[dstIdx] = data[srcIdx] ?? 255
      pixels[dstIdx + 1] = data[srcIdx + 1] ?? 255
      pixels[dstIdx + 2] = data[srcIdx + 2] ?? 255
      pixels[dstIdx + 3] = data[srcIdx + 3] ?? 255
      if (clearSource) {
        data[srcIdx] = bg.r
        data[srcIdx + 1] = bg.g
        data[srcIdx + 2] = bg.b
        data[srcIdx + 3] = bg.a
      }
    }
  }
  return { x: x0, y: y0, width: sw, height: sh, transparent, bgColor: bgColorHex, pixels }
}

function pointInsidePath(px: number, py: number, poly: readonly Point2D[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const a = poly[i]!
    const b = poly[j]!
    const dy = b.y - a.y
    const safeDy = Math.abs(dy) < 1e-8 ? (dy < 0 ? -1e-8 : 1e-8) : dy
    const hit = (a.y > py) !== (b.y > py) && px < ((b.x - a.x) * (py - a.y)) / safeDy + a.x
    if (hit) inside = !inside
  }
  return inside
}

export function extractLassoSelection(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  points: readonly Point2D[],
  bgColorHex: string,
  transparent: boolean,
  clearSource: boolean,
): SelectionBuffer | null {
  if (points.length < 3) return null
  let minX = width
  let minY = height
  let maxX = 0
  let maxY = 0
  for (const pt of points) {
    minX = Math.min(minX, Math.floor(pt.x))
    minY = Math.min(minY, Math.floor(pt.y))
    maxX = Math.max(maxX, Math.ceil(pt.x))
    maxY = Math.max(maxY, Math.ceil(pt.y))
  }
  minX = Math.max(0, minX)
  minY = Math.max(0, minY)
  maxX = Math.min(width, maxX)
  maxY = Math.min(height, maxY)
  const sw = maxX - minX
  const sh = maxY - minY
  if (sw < 1 || sh < 1) return null

  const pixels = new Uint8ClampedArray(sw * sh * 4)
  const mask = new Uint8Array(sw * sh)
  const bg = hexToRgba(bgColorHex)
  let anyPixel = false

  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      const inside = pointInsidePath(minX + x + 0.5, minY + y + 0.5, points)
      if (!inside) continue
      anyPixel = true
      const srcIdx = ((minY + y) * width + (minX + x)) * 4
      const dstIdx = (y * sw + x) * 4
      mask[y * sw + x] = 1
      pixels[dstIdx] = data[srcIdx] ?? 255
      pixels[dstIdx + 1] = data[srcIdx + 1] ?? 255
      pixels[dstIdx + 2] = data[srcIdx + 2] ?? 255
      pixels[dstIdx + 3] = data[srcIdx + 3] ?? 255
      if (clearSource) {
        data[srcIdx] = bg.r
        data[srcIdx + 1] = bg.g
        data[srcIdx + 2] = bg.b
        data[srcIdx + 3] = bg.a
      }
    }
  }
  if (!anyPixel) return null
  return { x: minX, y: minY, width: sw, height: sh, transparent, bgColor: bgColorHex, pixels, mask }
}

export function blitSelection(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  sel: SelectionBuffer,
): void {
  const ox = Math.round(sel.x)
  const oy = Math.round(sel.y)
  const bg = hexToRgba(sel.bgColor)
  for (let y = 0; y < sel.height; y += 1) {
    const dy = oy + y
    if (dy < 0 || dy >= height) continue
    for (let x = 0; x < sel.width; x += 1) {
      const dx = ox + x
      if (dx < 0 || dx >= width) continue
      if (sel.mask && sel.mask[y * sel.width + x] !== 1) continue
      const srcIdx = (y * sel.width + x) * 4
      if (sel.transparent && colorsMatch(sel.pixels, srcIdx, bg)) continue
      const dstIdx = (dy * width + dx) * 4
      data[dstIdx] = sel.pixels[srcIdx] ?? 255
      data[dstIdx + 1] = sel.pixels[srcIdx + 1] ?? 255
      data[dstIdx + 2] = sel.pixels[srcIdx + 2] ?? 255
      data[dstIdx + 3] = sel.pixels[srcIdx + 3] ?? 255
    }
  }
}

export { flipPixelData, flattenShapeToCanvas, invertPixelData, polygonSvgPointsAttr, rotatePixelData, stretchSkewCanvas, type RotatedPixels } from './paintRasterOps'
