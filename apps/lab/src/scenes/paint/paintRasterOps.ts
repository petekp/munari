// Paint raster ops — image-level pixel transforms, shape flattening, and SVG points.

import { getMaterialEntry } from './paintMaterials'
import { polygonVerticesFor, shapeSvgPath } from './paintShapeLaw'
import type { PaintShape, Point2D } from './paintTypes'

export function invertPixelData(data: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255 - (data[i] ?? 0)
    data[i + 1] = 255 - (data[i + 1] ?? 0)
    data[i + 2] = 255 - (data[i + 2] ?? 0)
  }
}

export function flipPixelData(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  axis: 'horizontal' | 'vertical',
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length)
  for (let y = 0; y < height; y += 1) {
    const sy = axis === 'vertical' ? height - 1 - y : y
    for (let x = 0; x < width; x += 1) {
      const sx = axis === 'horizontal' ? width - 1 - x : x
      const s = (sy * width + sx) * 4
      const d = (y * width + x) * 4
      out[d] = src[s] ?? 0
      out[d + 1] = src[s + 1] ?? 0
      out[d + 2] = src[s + 2] ?? 0
      out[d + 3] = src[s + 3] ?? 255
    }
  }
  return out
}

export interface RotatedPixels {
  readonly width: number
  readonly height: number
  readonly pixels: Uint8ClampedArray
}

export function rotatePixelData(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  degrees: 90 | 180 | 270,
): RotatedPixels {
  const nextW = degrees === 180 ? width : height
  const nextH = degrees === 180 ? height : width
  const out = new Uint8ClampedArray(nextW * nextH * 4)

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let dx = x
      let dy = y
      if (degrees === 90) {
        dx = height - 1 - y
        dy = x
      } else if (degrees === 180) {
        dx = width - 1 - x
        dy = height - 1 - y
      } else {
        dx = y
        dy = width - 1 - x
      }
      const s = (y * width + x) * 4
      const d = (dy * nextW + dx) * 4
      out[d] = src[s] ?? 0
      out[d + 1] = src[s + 1] ?? 0
      out[d + 2] = src[s + 2] ?? 0
      out[d + 3] = src[s + 3] ?? 255
    }
  }
  return { width: nextW, height: nextH, pixels: out }
}

export function stretchSkewCanvas(
  source: HTMLCanvasElement,
  stretchXPercent: number,
  stretchYPercent: number,
  skewXDeg: number,
  skewYDeg: number,
  bgColor: string,
): HTMLCanvasElement {
  const sx = Math.max(0.1, stretchXPercent / 100)
  const sy = Math.max(0.1, stretchYPercent / 100)
  const tx = Math.tan((Math.max(-60, Math.min(60, skewXDeg)) * Math.PI) / 180)
  const ty = Math.tan((Math.max(-60, Math.min(60, skewYDeg)) * Math.PI) / 180)
  const baseW = Math.max(1, Math.round(source.width * sx))
  const baseH = Math.max(1, Math.round(source.height * sy))
  const nextW = Math.min(1600, Math.max(64, Math.round(baseW + Math.abs(tx) * baseH)))
  const nextH = Math.min(1600, Math.max(64, Math.round(baseH + Math.abs(ty) * baseW)))

  const out = document.createElement('canvas')
  out.width = nextW
  out.height = nextH
  const ctx = out.getContext('2d')
  if (!ctx) return out
  ctx.fillStyle = bgColor
  ctx.fillRect(0, 0, nextW, nextH)
  const offsetX = tx < 0 ? Math.abs(tx) * baseH : 0
  const offsetY = ty < 0 ? Math.abs(ty) * baseW : 0
  ctx.setTransform(sx, ty * sx, tx * sy, sy, offsetX, offsetY)
  ctx.drawImage(source, 0, 0)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  return out
}

/**
 * Flattens a Munari material shape onto the 2D pixel canvas, preserving its
 * contour, cast shadow hint, subtle specular highlight, and any plaque text.
 */
export function flattenShapeToCanvas(
  ctx: CanvasRenderingContext2D,
  shape: PaintShape,
  inkCanvas?: HTMLCanvasElement | null,
): void {
  const entry = getMaterialEntry(shape.material)
  ctx.save()
  const cx = shape.x + shape.width * 0.5
  const cy = shape.y + shape.height * 0.5
  ctx.translate(cx, cy)
  ctx.rotate(shape.rotation)
  ctx.translate(-shape.width * 0.5, -shape.height * 0.5)

  const pathStr = shapeSvgPath(shape.kind, shape.width, shape.height, shape.polygonPoints)
  const path = new Path2D(pathStr)

  if (shape.shadowOpacity > 0.01) {
    ctx.shadowColor = `rgba(9, 13, 22, ${Math.min(0.65, shape.shadowOpacity)})`
    ctx.shadowBlur = Math.max(4, shape.shadowBlur * 0.8 + shape.elevation * 0.25)
    ctx.shadowOffsetX = Math.max(2, shape.elevation * 0.22)
    ctx.shadowOffsetY = Math.max(3, shape.elevation * 0.34)
  }

  if (shape.fillMode !== 'outline') {
    if (entry.isGlass) {
      ctx.globalAlpha = 0.42
      ctx.fillStyle = shape.color
      ctx.fill(path)
      ctx.globalAlpha = 0.72
      const grad = ctx.createLinearGradient(0, 0, shape.width, shape.height)
      grad.addColorStop(0, 'rgba(255,255,255,0.65)')
      grad.addColorStop(0.5, 'rgba(255,255,255,0.08)')
      grad.addColorStop(1, 'rgba(255,255,255,0.32)')
      ctx.fillStyle = grad
      ctx.fill(path)
      ctx.globalAlpha = 1
    } else {
      ctx.fillStyle = shape.color
      ctx.fill(path)
      ctx.shadowColor = 'transparent'
      const grad = ctx.createLinearGradient(0, 0, shape.width, shape.height)
      grad.addColorStop(0, 'rgba(255,255,255,0.28)')
      grad.addColorStop(0.5, 'rgba(255,255,255,0)')
      grad.addColorStop(1, 'rgba(0,0,0,0.22)')
      ctx.fillStyle = grad
      ctx.fill(path)
    }
  }

  if (shape.fillMode !== 'solid' && shape.strokeWidth > 0) {
    ctx.shadowColor = 'transparent'
    ctx.strokeStyle = shape.rimColor
    ctx.lineWidth = shape.strokeWidth
    ctx.stroke(path)
  }

  if (inkCanvas) {
    ctx.save()
    ctx.shadowColor = 'transparent'
    ctx.clip(path)
    ctx.drawImage(inkCanvas, 0, 0, shape.width, shape.height)
    ctx.restore()
  }

  if (shape.text) {
    ctx.shadowColor = 'transparent'
    const weight = shape.fontBold ? 'bold' : 'normal'
    const style = shape.fontItalic ? 'italic' : 'normal'
    const size = shape.fontSize ?? 18
    const fam = shape.fontFamily ?? 'Arial'
    ctx.font = `${style} ${weight} ${size}px ${fam}`
    ctx.fillStyle = shape.rimColor
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const lines = shape.text.split('\n')
    const lineH = size * 1.2
    const startY = shape.height * 0.5 - ((lines.length - 1) * lineH) * 0.5
    lines.forEach((line, idx) => ctx.fillText(line, shape.width * 0.5, startY + idx * lineH))
  }

  ctx.restore()
}

export function polygonSvgPointsAttr(kind: PaintShape['kind'], w: number, h: number, custom?: readonly Point2D[]): string {
  return polygonVerticesFor(kind, custom)
    .map((p) => `${(p.x * w).toFixed(1)},${(p.y * h).toFixed(1)}`)
    .join(' ')
}
