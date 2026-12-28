// Surface views — a window into one paint, in the same bottom-up uv as its anchors.
// The full source has no dependency on anchor measurements. A named window
// needs both ends from that paint, even when a newer layout has the missing end.

import type { DomPaintReceipt } from '../paint/domPaintReceipt'
import type { SourceUvRect } from './surfaceAnchors'

function anchor(paint: DomPaintReceipt, name: string): SourceUvRect | null {
  const { anchors } = paint
  if (anchors.status !== 'measured' || !Object.hasOwn(anchors.boxes, name)) return null
  const box = anchors.boxes[name]
  return box && box.cssWidth > 0 && box.cssHeight > 0 ? box : null
}

export function surfaceViewRegion(paint: DomPaintReceipt, from?: string, through?: string): SourceUvRect | null {
  const [width, height] = paint.paintedSize
  if (!(width > 0 && height > 0)) return null
  if (from === undefined) {
    if (through !== undefined) return null
    return { uMin: 0, vMin: 0, uMax: 1, vMax: 1, cssWidth: width, cssHeight: height }
  }
  const first = anchor(paint, from)
  const last = through === undefined ? first : anchor(paint, through)
  if (!first || !last) return null
  const uMin = Math.max(0, Math.min(first.uMin, last.uMin))
  const vMin = Math.max(0, Math.min(first.vMin, last.vMin))
  const uMax = Math.min(1, Math.max(first.uMax, last.uMax))
  const vMax = Math.min(1, Math.max(first.vMax, last.vMax))
  if (!(uMax > uMin && vMax > vMin)) return null
  return { uMin, vMin, uMax, vMax, cssWidth: width * (uMax - uMin), cssHeight: height * (vMax - vMin) }
}

/** Centred like object-fit. The visible uv, including a cover crop, also maps input outside a held view. */
export function fitSurfaceView(box: SourceUvRect, width: number, height: number, fit: 'contain' | 'cover') {
  if (!(width > 0 && height > 0)) return null
  const sx = width / box.cssWidth
  const sy = height / box.cssHeight
  const scale = fit === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy)
  const w = Math.min(width, box.cssWidth * scale)
  const h = Math.min(height, box.cssHeight * scale)
  const du = fit === 'cover' ? (box.uMax - box.uMin) * (1 - sx / scale) / 2 : 0
  const dv = fit === 'cover' ? (box.vMax - box.vMin) * (1 - sy / scale) / 2 : 0
  return {
    width: w, height: h,
    uMin: box.uMin + du, uMax: box.uMax - du,
    vMin: box.vMin + dv, vMax: box.vMax - dv,
  }
}
