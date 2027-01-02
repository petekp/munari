// Paint surface ink — physically inspired reaction engine mapping Pencil,
// Brush, Airbrush (Spraypaint), Line, and Eraser onto each Munari material's
// retained texture buffer.
//
// The law: equivalent strokes look genuinely different on different materials.
// Relief samplers match the spatial scales used by Munari's compiled finish
// shaders (grip dots, brushed grooves, paper tooth, hex comb, foil creases,
// velvet pile) in shape content px so rubbing graphite over grip rubber catches
// raised nubs while spraying wet lacquer triggers downward gravity drips and
// spraying crystal glass beads into frosted droplets that cloud refraction.
//
// Ownership: this module owns pure pixel/ink math (zero React, zero DOM, zero
// GPU state). `PaintStage.tsx` owns per-shape buffer lifecycles and uploads.

import { hexToRgba, type Rgba } from './paintRaster'
import { BRUSH_HEADS, type BrushHeadId, type PaintShape, type Point2D } from './paintTypes'

import { MATERIAL_INK_PROFILES, type InkBuffer, type InkTextureKind, type MaterialInkProfile } from './paintInkProfiles'
export { MATERIAL_INK_PROFILES, getMaterialReactionHint, type InkBuffer, type InkTextureKind, type MaterialInkProfile } from './paintInkProfiles'


function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

function hash2(ix: number, iy: number): number {
  const s = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123
  return s - Math.floor(s)
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const ux = fx * fx * (3 - 2 * fx)
  const uy = fy * fy * (3 - 2 * fy)
  const a = hash2(ix, iy)
  const b = hash2(ix + 1, iy)
  const c = hash2(ix, iy + 1)
  const d = hash2(ix + 1, iy + 1)
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
}

function sampleDotsRelief(cx: number, cy: number): number {
  const scale = 8
  const fx = cx / scale - Math.floor(cx / scale) - 0.5
  const fy = cy / scale - Math.floor(cy / scale) - 0.5
  const dist = Math.hypot(fx, fy)
  if (dist < 0.24) return 1
  if (dist < 0.34) return 0.14 + (0.34 - dist) * 6
  return 0.12
}

function sampleHoneycombRelief(cx: number, cy: number): number {
  const scale = 16
  const qx = cx / scale
  const qy = cy / scale
  const py = 1.7320508
  const ax = qx - Math.floor(qx) - 0.5
  const ay = qy - Math.floor(qy / py) * py - py * 0.5
  const bx = qx - 0.5 - Math.floor(qx - 0.5) - 0.5
  const by = qy - py * 0.5 - Math.floor((qy - py * 0.5) / py) * py - py * 0.5
  const dA = Math.hypot(ax, ay)
  const dB = Math.hypot(bx, by)
  const edge = Math.min(dA, dB)
  // Raised hexagonal rim around each recessed cell center.
  return clamp(edge * 2.2 - 0.18, 0.15, 1)
}

function sampleFacetRelief(cx: number, cy: number): number {
  const qx = cx / 20
  const qy = cy / 20
  const cellX = Math.floor(qx)
  const cellY = Math.floor(qy)
  let nearest = 8
  let second = 8
  for (let oy = -1; oy <= 1; oy += 1) {
    for (let ox = -1; ox <= 1; ox += 1) {
      const nx = cellX + ox
      const ny = cellY + oy
      const px = nx + hash2(nx, ny)
      const py = ny + hash2(nx + 19.19, ny + 19.19)
      const d = Math.hypot(px - qx, py - qy)
      if (d < nearest) {
        second = nearest
        nearest = d
      } else if (d < second) {
        second = d
      }
    }
  }
  const ridge = clamp(1 - (second - nearest) * 5.2, 0, 1)
  return 0.25 + ridge * 0.75
}

/**
 * Samples the procedural surface catch factor `[0..1]` for a material at
 * shape content coordinates `(contentX, contentY)` in CSS px.
 */
export function sampleMaterialCatch(kind: InkTextureKind, contentX: number, contentY: number): number {
  switch (kind) {
    case 'paper-tooth': {
      const n1 = valueNoise(contentX / 3.4, contentY / 3.4)
      const n2 = valueNoise(contentX / 1.5 + 11.7, contentY / 1.5 + 7.3)
      return clamp((n1 * 0.6 + n2 * 0.4) * 1.45 - 0.22, 0.14, 1)
    }
    case 'brushed-h': {
      const g1 = valueNoise(contentX / 32, contentY / 1.35)
      const g2 = valueNoise(contentX / 14 + 31.7, contentY / 0.85 + 9.2)
      return clamp((g1 * 0.65 + g2 * 0.35) * 1.35 - 0.18, 0.18, 1)
    }
    case 'dots':
      return sampleDotsRelief(contentX, contentY)
    case 'honeycomb':
      return sampleHoneycombRelief(contentX, contentY)
    case 'facets':
      return sampleFacetRelief(contentX, contentY)
    case 'velvet-pile': {
      const p = valueNoise(contentX / 9.5, contentY / 9.5)
      const nap = valueNoise(contentX / 2.2 + 5.1, contentY / 2.2 + 3.7)
      return clamp(0.45 + p * 0.35 + nap * 0.2, 0.35, 1)
    }
    case 'glass-frosted': {
      const etch = valueNoise(contentX / 2.1, contentY / 2.1)
      return clamp(0.55 + etch * 0.55, 0.45, 1)
    }
    case 'wax': {
      const w = valueNoise(contentX / 6.5, contentY / 6.5)
      return clamp(0.5 + w * 0.45, 0.4, 1)
    }
    case 'gloss':
    case 'glass-clear': {
      const slip = valueNoise(contentX / 18, contentY / 18)
      return clamp(0.42 + slip * 0.58, 0.25, 1)
    }
    case 'matte':
      return clamp(0.72 + valueNoise(contentX / 3.8, contentY / 3.8) * 0.32, 0.62, 1)
  }
}

export function createInkBuffer(shapeWidth: number, shapeHeight: number): InkBuffer {
  const width = Math.max(96, Math.min(512, Math.round(shapeWidth * 2)))
  const height = Math.max(96, Math.min(512, Math.round(shapeHeight * 2)))
  return {
    width,
    height,
    pixels: new Uint8ClampedArray(width * height * 4),
    dripMap: new Float32Array(width * height),
  }
}

/** Alpha-over source-over compositing in straight RGBA space. */
function blendPixel(buf: InkBuffer, px: number, py: number, rgb: Rgba, alpha: number): void {
  if (alpha <= 0.004 || px < 0 || py < 0 || px >= buf.width || py >= buf.height) return
  const a = clamp(alpha, 0, 1)
  const idx = (py * buf.width + px) * 4
  const dstA = (buf.pixels[idx + 3] ?? 0) / 255
  const outA = a + dstA * (1 - a)
  if (outA <= 1e-4) return
  const srcW = a / outA
  const dstW = (dstA * (1 - a)) / outA
  buf.pixels[idx] = Math.round(rgb.r * srcW + (buf.pixels[idx] ?? 0) * dstW)
  buf.pixels[idx + 1] = Math.round(rgb.g * srcW + (buf.pixels[idx + 1] ?? 0) * dstW)
  buf.pixels[idx + 2] = Math.round(rgb.b * srcW + (buf.pixels[idx + 2] ?? 0) * dstW)
  buf.pixels[idx + 3] = Math.round(outA * 255)
}

function walkSegment(p0: Point2D, p1: Point2D, stepPx: number, visit: (x: number, y: number, dist: number) => void): void {
  const len = Math.hypot(p1.x - p0.x, p1.y - p0.y)
  const steps = Math.max(1, Math.ceil(len / Math.max(0.5, stepPx)))
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    visit(p0.x + (p1.x - p0.x) * t, p0.y + (p1.y - p0.y) * t, t * len)
  }
}

function stampInkDab(
  buf: InkBuffer,
  shape: Pick<PaintShape, 'width' | 'height'>,
  profile: MaterialInkProfile,
  cx: number,
  cy: number,
  radiusPx: number,
  rgb: Rgba,
  strength: number,
  softEdge: boolean,
): void {
  const reach = radiusPx + (profile.spreadPx * buf.width) / Math.max(1, shape.width)
  const x0 = Math.max(0, Math.floor(cx - reach))
  const x1 = Math.min(buf.width - 1, Math.ceil(cx + reach))
  const y0 = Math.max(0, Math.floor(cy - reach))
  const y1 = Math.min(buf.height - 1, Math.ceil(cy + reach))
  const scaleX = shape.width / buf.width
  const scaleY = shape.height / buf.height

  for (let py = y0; py <= y1; py += 1) {
    const dy = py - cy
    for (let px = x0; px <= x1; px += 1) {
      const dx = px - cx
      const dist = Math.hypot(dx, dy)
      if (dist > reach) continue
      const falloff = softEdge || profile.spreadPx > 0.6
        ? clamp(1 - dist / Math.max(0.5, reach), 0, 1) ** 1.25
        : dist <= radiusPx + 0.35 ? 1 : clamp(1 - (dist - radiusPx) / Math.max(0.5, reach - radiusPx), 0, 1)
      const catchVal = sampleMaterialCatch(profile.texture, px * scaleX, py * scaleY)
      blendPixel(buf, px, py, rgb, strength * falloff * catchVal)
    }
  }
}

/** Draws a material-reactive pencil segment mapped in shape UV `[0..1]²`. */
export function applySurfacePencilSegment(
  buf: InkBuffer,
  shape: Pick<PaintShape, 'material' | 'width' | 'height'>,
  uv0: Point2D,
  uv1: Point2D,
  colorHex: string,
  strokeSeed = 1,
): void {
  const profile = MATERIAL_INK_PROFILES[shape.material]
  const rgb = hexToRgba(colorHex)
  const p0 = { x: uv0.x * buf.width, y: uv0.y * buf.height }
  const p1 = { x: uv1.x * buf.width, y: uv1.y * buf.height }
  const baseRadius = profile.texture === 'velvet-pile' ? 2.4 : profile.texture === 'dots' ? 3.2 : 1.7

  walkSegment(p0, p1, 1.1, (x, y, dist) => {
    const skipNoise = valueNoise(dist * 0.22 + strokeSeed * 17.3, strokeSeed * 3.1)
    if (profile.pencilSkip > 0 && skipNoise < profile.pencilSkip) return
    stampInkDab(buf, shape, profile, x, y, baseRadius, rgb, profile.pencilAdhesion, profile.spreadPx > 0.6)
    // Brushed metal pulls tiny graphite streaks horizontally along the machining grain.
    if (profile.streakX > 0.4) {
      stampInkDab(buf, shape, profile, x + 3 * profile.streakX, y, baseRadius * 0.8, rgb, profile.pencilAdhesion * 0.45, true)
      stampInkDab(buf, shape, profile, x - 3 * profile.streakX, y, baseRadius * 0.8, rgb, profile.pencilAdhesion * 0.45, true)
    }
  })
}

/** Draws a material-reactive brush segment mapped in shape UV `[0..1]²`. */
export function applySurfaceBrushSegment(
  buf: InkBuffer,
  shape: Pick<PaintShape, 'material' | 'width' | 'height'>,
  uv0: Point2D,
  uv1: Point2D,
  headId: BrushHeadId,
  colorHex: string,
): void {
  const head = BRUSH_HEADS.find((h) => h.id === headId) ?? BRUSH_HEADS[1]!
  const profile = MATERIAL_INK_PROFILES[shape.material]
  const rgb = hexToRgba(colorHex)
  const p0 = { x: uv0.x * buf.width, y: uv0.y * buf.height }
  const p1 = { x: uv1.x * buf.width, y: uv1.y * buf.height }
  const rPx = Math.max(1.5, (head.size * 0.55 * buf.width) / Math.max(1, shape.width))

  walkSegment(p0, p1, Math.max(1, rPx * 0.4), (x, y) => {
    stampInkDab(buf, shape, profile, x, y, rPx, rgb, profile.brushOpacity, head.kind === 'round')
    if (profile.streakX > 0.4) {
      stampInkDab(buf, shape, profile, x + rPx * 0.9, y, rPx * 0.72, rgb, profile.brushOpacity * 0.35, true)
    }
  })
}

function runGravityDrip(
  buf: InkBuffer,
  profile: MaterialInkProfile,
  px: number,
  py: number,
  rgb: Rgba,
  rng: () => number,
): void {
  const x = Math.max(0, Math.min(buf.width - 1, Math.round(px)))
  const y = Math.max(0, Math.min(buf.height - 1, Math.round(py)))
  // Pool wet paint in 4x4 px cells so lingering sprays reliably coalesce and run downward.
  const cx = Math.min(buf.width - 1, Math.floor(x / 4) * 4)
  const cy = Math.min(buf.height - 1, Math.floor(y / 4) * 4)
  const idx = cy * buf.width + cx
  const next = (buf.dripMap[idx] ?? 0) + profile.dripRate * (0.18 + rng() * 0.16)
  buf.dripMap[idx] = next
  if (next < 0.9) return

  buf.dripMap[idx] = 0.2
  const dripLen = Math.round((14 + rng() * 34) * profile.dripRate)
  const dripX = Math.max(1, Math.min(buf.width - 2, cx + Math.floor(rng() * 4)))
  for (let dy = 1; dy <= dripLen; dy += 1) {
    const yy = cy + dy
    if (yy >= buf.height) break
    const isDropHead = dy > dripLen - 4
    const alpha = (0.58 + 0.34 * (dy / dripLen)) * (isDropHead ? 1 : 0.78)
    blendPixel(buf, dripX, yy, rgb, alpha)
    if (isDropHead) {
      blendPixel(buf, dripX - 1, yy, rgb, alpha * 0.7)
      blendPixel(buf, dripX + 1, yy, rgb, alpha * 0.7)
    }
  }
}

/** Sprays material-reactive aerosol mist, beading droplets, and wet lacquer drips. */
export function applySurfaceSpray(
  buf: InkBuffer,
  shape: Pick<PaintShape, 'material' | 'width' | 'height'>,
  uv: Point2D,
  radiusDocPx: number,
  colorHex: string,
  rng: () => number = Math.random,
): void {
  const profile = MATERIAL_INK_PROFILES[shape.material]
  const rgb = hexToRgba(colorHex)
  const cx = uv.x * buf.width
  const cy = uv.y * buf.height
  const rBuf = Math.max(4, (radiusDocPx * buf.width) / Math.max(1, shape.width))
  const scaleX = shape.width / buf.width
  const scaleY = shape.height / buf.height
  const count = Math.max(12, Math.round(radiusDocPx * 1.6))

  for (let i = 0; i < count; i += 1) {
    const angle = rng() * Math.PI * 2
    const dist = Math.sqrt(rng()) * rBuf
    const dx = Math.cos(angle) * dist * (1 + profile.streakX * 0.45)
    const dy = Math.sin(angle) * dist * (1 - profile.streakX * 0.25)
    const px = Math.round(cx + dx)
    const py = Math.round(cy + dy)
    if (px < 0 || py < 0 || px >= buf.width || py >= buf.height) continue

    const catchVal = sampleMaterialCatch(profile.texture, px * scaleX, py * scaleY)
    const isBead = profile.beadStrength > 0.3 && rng() < profile.beadStrength * 0.55
    if (isBead) {
      const beadR = 1.2 + rng() * 1.8
      stampInkDab(buf, shape, profile, px, py, beadR, rgb, 0.55 + rng() * 0.35, true)
    } else {
      const dotAlpha = (0.36 + rng() * 0.34) * catchVal
      blendPixel(buf, px, py, rgb, dotAlpha)
      if (profile.spreadPx > 0.8) {
        blendPixel(buf, px + 1, py, rgb, dotAlpha * 0.55)
        blendPixel(buf, px - 1, py, rgb, dotAlpha * 0.55)
        blendPixel(buf, px, py + 1, rgb, dotAlpha * 0.55)
      }
    }

    if (profile.dripRate > 0.35 && dist < rBuf * 0.55) {
      runGravityDrip(buf, profile, px, py, rgb, rng)
    }
  }
}

/** Draws a straight line directly across a shape's surface with material tooth. */
export function applySurfaceLineSegment(
  buf: InkBuffer,
  shape: Pick<PaintShape, 'material' | 'width' | 'height'>,
  uv0: Point2D,
  uv1: Point2D,
  colorHex: string,
  lineWidthDocPx: number,
): void {
  const profile = MATERIAL_INK_PROFILES[shape.material]
  const rgb = hexToRgba(colorHex)
  const p0 = { x: uv0.x * buf.width, y: uv0.y * buf.height }
  const p1 = { x: uv1.x * buf.width, y: uv1.y * buf.height }
  const rPx = Math.max(1.1, (lineWidthDocPx * 0.5 * buf.width) / Math.max(1, shape.width))
  walkSegment(p0, p1, 1.0, (x, y) => {
    stampInkDab(buf, shape, profile, x, y, rPx, rgb, profile.brushOpacity, true)
  })
}

/** Erases ink from a shape surface; plush velvet retains partial stain per swipe. */
export function applySurfaceEraserSegment(
  buf: InkBuffer,
  shape: Pick<PaintShape, 'material' | 'width' | 'height'>,
  uv0: Point2D,
  uv1: Point2D,
  eraserSizeDocPx: number,
): void {
  const profile = MATERIAL_INK_PROFILES[shape.material]
  const p0 = { x: uv0.x * buf.width, y: uv0.y * buf.height }
  const p1 = { x: uv1.x * buf.width, y: uv1.y * buf.height }
  const rPx = Math.max(2, (eraserSizeDocPx * 0.55 * buf.width) / Math.max(1, shape.width))
  const keep = profile.eraseResistance
  // Apply resistance once per pixel per swipe rather than compounding across overlapping stamps.
  const touched = new Uint8Array(buf.width * buf.height)

  walkSegment(p0, p1, Math.max(1.2, rPx * 0.45), (cx, cy) => {
    const x0 = Math.max(0, Math.floor(cx - rPx))
    const x1 = Math.min(buf.width - 1, Math.ceil(cx + rPx))
    const y0 = Math.max(0, Math.floor(cy - rPx))
    const y1 = Math.min(buf.height - 1, Math.ceil(cy + rPx))
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        if (Math.hypot(px - cx, py - cy) > rPx) continue
        const pIdx = py * buf.width + px
        if (touched[pIdx] === 1) continue
        touched[pIdx] = 1
        const idx = pIdx * 4
        buf.pixels[idx + 3] = Math.round((buf.pixels[idx + 3] ?? 0) * keep)
        buf.dripMap[pIdx] = 0
      }
    }
  })
}
