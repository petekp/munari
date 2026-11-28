// CPU aperture field generator for the WebGPU `Refraction` scene — produces
// the box-filtered ink texture and signed outward/inward grassfire spread maps
// matching `refractionLaw.ts` and `refractionNodes.ts` without Three.js.

import { spreadDecay, spreadPasses } from './refractionLaw'

const sizeInTexels = (px: number, stageW: number, stageH: number) => ({
  w: Math.max(4, Math.round(stageW / px)),
  h: Math.max(4, Math.round(stageH / px)),
})

export type RefractionFormKind = 'square' | 'circle' | 'grid'

export interface RefractionCpuFieldInput {
  readonly stageW: number
  readonly stageH: number
  readonly fieldPx: number
  readonly spreadPx: number
  readonly spreadReachPx: number
  readonly apertureFloor: number
  readonly apertureCeil: number
  readonly apertureDetail: number
  readonly form: RefractionFormKind
  readonly docEl?: HTMLElement | null
}

export interface RefractionCpuFieldOutput {
  readonly inkWidth: number
  readonly inkHeight: number
  readonly inkRgba: Uint8Array<ArrayBuffer>
  readonly spreadWidth: number
  readonly spreadHeight: number
  readonly spreadHollowRgba: Uint8Array<ArrayBuffer>
}

const PAPER_INK = 0.1333
const RASTER_SCALE = 0.5

function fillRectInk(buf: Float32Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, val: number) {
  const minX = Math.max(0, Math.floor(x0))
  const maxX = Math.min(w - 1, Math.ceil(x1))
  const minY = Math.max(0, Math.floor(y0))
  const maxY = Math.min(h - 1, Math.ceil(y1))
  for (let y = minY; y <= maxY; y++) {
    const row = y * w
    for (let x = minX; x <= maxX; x++) {
      const idx = row + x
      if (val > buf[idx]!) buf[idx] = val
    }
  }
}

function fillCircleInk(buf: Float32Array, w: number, h: number, cx: number, cy: number, r: number, val: number) {
  const minX = Math.max(0, Math.floor(cx - r))
  const maxX = Math.min(w - 1, Math.ceil(cx + r))
  const minY = Math.max(0, Math.floor(cy - r))
  const maxY = Math.min(h - 1, Math.ceil(cy + r))
  const r2 = r * r
  for (let y = minY; y <= maxY; y++) {
    const dy = y + 0.5 - cy
    const row = y * w
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - cx
      if (dx * dx + dy * dy <= r2) {
        const idx = row + x
        if (val > buf[idx]!) buf[idx] = val
      }
    }
  }
}

function paintTextBlockLines(buf: Float32Array, w: number, h: number, left: number, top: number, width: number, height: number, pitch: number, ink: number) {
  for (let y = top + 2; y + 2 < top + height; y += pitch) {
    fillRectInk(buf, w, h, left, y, left + width * 0.92, y + 2, ink)
  }
}

function paintFallbackDoc(buf: Float32Array, rw: number, rh: number, form: RefractionFormKind) {
  const s = RASTER_SCALE
  fillRectInk(buf, rw, rh, 38 * s, 34 * s, 160 * s, 44 * s, 0.36)
  fillRectInk(buf, rw, rh, 38 * s, 56 * s, 270 * s, 96 * s, 0.62)
  fillRectInk(buf, rw, rh, 38 * s, 114 * s, 522 * s, 117 * s, 0.52)
  paintTextBlockLines(buf, rw, rh, 38 * s, 134 * s, 148 * s, 180 * s, 8.5 * s, 0.42)
  paintTextBlockLines(buf, rw, rh, 212 * s, 134 * s, 148 * s, 175 * s, 8.5 * s, 0.34)
  fillRectInk(buf, rw, rh, 38 * s, 336 * s, 240 * s, 360 * s, 0.42)
  fillRectInk(buf, rw, rh, 38 * s, 378 * s, 522 * s, 394 * s, 0.34)

  const figL = 402 * s
  const figT = 170 * s
  const figS = 108 * s
  if (form === 'square') {
    fillRectInk(buf, rw, rh, figL, figT, figL + figS, figT + figS, 0.96)
  } else if (form === 'circle') {
    fillCircleInk(buf, rw, rh, figL + figS * 0.5, figT + figS * 0.5, figS * 0.5, 0.96)
  } else {
    const gap = 4 * s
    const cell = (figS - gap * 2) / 3
    for (let idx = 0; idx < 9; idx++) {
      const col = idx % 3
      const row = Math.floor(idx / 3)
      const cx = figL + col * (cell + gap)
      const cy = figT + row * (cell + gap)
      fillRectInk(buf, rw, rh, cx, cy, cx + cell, cy + cell, idx % 2 === 0 ? 0.96 : 0.28)
    }
  }
}

function paintDocFromDom(buf: Float32Array, rw: number, rh: number, docEl: HTMLElement, form: RefractionFormKind) {
  const docRect = docEl.getBoundingClientRect()
  if (docRect.width <= 0 || docRect.height <= 0) {
    paintFallbackDoc(buf, rw, rh, form)
    return
  }
  const sx = rw / docRect.width
  const sy = rh / docRect.height
  const rel = (el: Element) => {
    const r = el.getBoundingClientRect()
    return {
      l: (r.left - docRect.left) * sx,
      t: (r.top - docRect.top) * sy,
      w: r.width * sx,
      h: r.height * sy,
    }
  }

  const eyebrow = docEl.querySelector('.refraction-eyebrow')
  if (eyebrow) {
    const b = rel(eyebrow)
    fillRectInk(buf, rw, rh, b.l, b.t, b.l + Math.min(b.w, 125 * sx), b.t + b.h, 0.36)
  }
  const title = docEl.querySelector('.refraction-title')
  if (title) {
    const b = rel(title)
    fillRectInk(buf, rw, rh, b.l, b.t + b.h * 0.12, b.l + Math.min(b.w, 235 * sx), b.t + b.h * 0.92, 0.64)
  }
  const rule = docEl.querySelector('.refraction-rule')
  if (rule) {
    const b = rel(rule)
    fillRectInk(buf, rw, rh, b.l, b.t, b.l + b.w, b.t + Math.max(1, b.h), 0.52)
  }
  const cols = docEl.querySelectorAll('.refraction-col')
  cols.forEach((col, i) => {
    const b = rel(col)
    paintTextBlockLines(buf, rw, rh, b.l, b.t, b.w, b.h, Math.max(2, 8.5 * sy), i === 0 ? 0.42 : 0.34)
  })
  const btns = docEl.querySelectorAll('.refraction-formbtn')
  btns.forEach((btn) => {
    const b = rel(btn)
    const active = btn.hasAttribute('data-on')
    fillRectInk(buf, rw, rh, b.l, b.t, b.l + b.w, b.t + b.h, active ? 0.72 : 0.38)
  })
  const foot = docEl.querySelector('.refraction-foot')
  if (foot) {
    const b = rel(foot)
    fillRectInk(buf, rw, rh, b.l, b.t, b.l + b.w, b.t + b.h, 0.34)
  }

  const figEl = docEl.querySelector('.refraction-form') ?? docEl.querySelector('.refraction-grid') ?? docEl.querySelector('.refraction-figure')
  if (figEl) {
    const b = rel(figEl)
    if (form === 'square') {
      fillRectInk(buf, rw, rh, b.l, b.t, b.l + b.w, b.t + b.h, 0.96)
    } else if (form === 'circle') {
      fillCircleInk(buf, rw, rh, b.l + b.w * 0.5, b.t + b.h * 0.5, Math.min(b.w, b.h) * 0.5, 0.96)
    } else {
      const cells = docEl.querySelectorAll('.refraction-grid > div')
      if (cells.length === 9) {
        cells.forEach((cell) => {
          const cb = rel(cell)
          fillRectInk(buf, rw, rh, cb.l, cb.t, cb.l + cb.w, cb.t + cb.h, cell.hasAttribute('data-on') ? 0.96 : 0.28)
        })
      }
    }
  }
}

function sampleRasterBilinear(buf: Float32Array, rw: number, rh: number, u: number, v: number): number {
  const x = Math.max(0, Math.min(rw - 1, u * rw - 0.5))
  const y = Math.max(0, Math.min(rh - 1, v * rh - 0.5))
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const x1 = Math.min(rw - 1, x0 + 1)
  const y1 = Math.min(rh - 1, y0 + 1)
  const fx = x - x0
  const fy = y - y0
  const a = buf[y0 * rw + x0]!
  const b = buf[y0 * rw + x1]!
  const c = buf[y1 * rw + x0]!
  const d = buf[y1 * rw + x1]!
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
}

function sampleBilinearGrid(grid: Float32Array, w: number, h: number, u: number, v: number): number {
  const cu = Math.max(0, Math.min(1, u))
  const cv = Math.max(0, Math.min(1, v))
  const x = Math.max(0, Math.min(w - 1, cu * w - 0.5))
  const y = Math.max(0, Math.min(h - 1, cv * h - 0.5))
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const x1 = Math.min(w - 1, x0 + 1)
  const y1 = Math.min(h - 1, y0 + 1)
  const fx = x - x0
  const fy = y - y0
  const a = grid[y0 * w + x0]!
  const b = grid[y0 * w + x1]!
  const c = grid[y1 * w + x0]!
  const d = grid[y1 * w + x1]!
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
}

function runGrassfire(
  ink: Float32Array,
  iw: number,
  ih: number,
  sw: number,
  sh: number,
  passes: number,
  floor: number,
  ceil: number,
  invert: boolean,
): Float32Array {
  const decay = spreadDecay(passes)
  const stepX = 0.5 / sw
  const stepY = 0.5 / sh
  const scale = 1 / Math.max(1e-4, ceil - floor)
  let src = ink
  let srcW = iw
  let srcH = ih
  let dst = new Float32Array(sw * sh)

  for (let p = 0; p < passes; p++) {
    const passFloor = p === 0 ? floor : 0
    const passScale = p === 0 ? scale : 1
    const passInvert = p === 0 && invert
    for (let sy = 0; sy < sh; sy++) {
      const v = (sy + 0.5) / sh
      for (let sx = 0; sx < sw; sx++) {
        const u = (sx + 0.5) / sw
        let best = 0
        for (let i = 0; i < 5; i++) {
          for (let j = 0; j < 5; j++) {
            const tx = (j - 2) * 0.5
            const ty = (i - 2) * 0.5
            const raw = sampleBilinearGrid(src, srcW, srcH, u + tx * stepX * 2, v + ty * stepY * 2)
            const h = Math.max(0, Math.min(1, (raw - passFloor) * passScale))
            const val = passInvert ? 1 - h : h
            const cand = val - decay * Math.hypot(tx, ty)
            if (cand > best) best = cand
          }
        }
        dst[sy * sw + sx] = best
      }
    }
    src = dst
    srcW = sw
    srcH = sh
    dst = new Float32Array(sw * sh)
  }
  return src
}

export function buildRefractionCpuField(input: RefractionCpuFieldInput): RefractionCpuFieldOutput {
  const rw = Math.max(16, Math.round(input.stageW * RASTER_SCALE))
  const rh = Math.max(16, Math.round(input.stageH * RASTER_SCALE))
  const raster = new Float32Array(rw * rh).fill(PAPER_INK)
  if (input.docEl) paintDocFromDom(raster, rw, rh, input.docEl, input.form)
  else paintFallbackDoc(raster, rw, rh, input.form)

  const { w: iw, h: ih } = sizeInTexels(input.fieldPx, input.stageW, input.stageH)
  const ink = new Float32Array(iw * ih)
  const inkRgba = new Uint8Array(iw * ih * 4)
  const stepX = 1 / (iw * 8)
  const stepY = 1 / (ih * 8)
  for (let fy = 0; fy < ih; fy++) {
    const v = (fy + 0.5) / ih
    for (let fx = 0; fx < iw; fx++) {
      const u = (fx + 0.5) / iw
      let sum = 0
      let vs = 0
      let vss = 0
      for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) {
          const ox = (j - 3.5) * 2 * stepX
          const oy = (i - 3.5) * 2 * stepY
          const dark = sampleRasterBilinear(raster, rw, rh, u + ox, v + oy)
          const lum = 1 - dark
          sum += dark
          vs += lum
          vss += lum * lum
        }
      }
      const mean = vs / 64
      const busy = Math.max(0, Math.min(1, Math.sqrt(Math.max(vss / 64 - mean * mean, 0)) * 2))
      const val = Math.max(0, Math.min(1, (sum / 64) * (1 - input.apertureDetail) + busy * input.apertureDetail))
      const idx = fy * iw + fx
      ink[idx] = val
      const byte = Math.round(val * 255)
      inkRgba[idx * 4] = byte
      inkRgba[idx * 4 + 1] = byte
      inkRgba[idx * 4 + 2] = byte
      inkRgba[idx * 4 + 3] = 255
    }
  }

  const { w: sw, h: sh } = sizeInTexels(input.spreadPx, input.stageW, input.stageH)
  const passes = spreadPasses(input.spreadReachPx, input.spreadPx)
  const spread = runGrassfire(ink, iw, ih, sw, sh, passes, input.apertureFloor, input.apertureCeil, false)
  const hollow = runGrassfire(ink, iw, ih, sw, sh, passes, input.apertureFloor, input.apertureCeil, true)
  const spreadHollowRgba = new Uint8Array(sw * sh * 4)
  for (let i = 0; i < sw * sh; i++) {
    spreadHollowRgba[i * 4] = Math.round(Math.max(0, Math.min(1, spread[i]!)) * 255)
    spreadHollowRgba[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, hollow[i]!)) * 255)
    spreadHollowRgba[i * 4 + 2] = 0
    spreadHollowRgba[i * 4 + 3] = 255
  }

  return {
    inkWidth: iw,
    inkHeight: ih,
    inkRgba,
    spreadWidth: sw,
    spreadHeight: sh,
    spreadHollowRgba,
  }
}
