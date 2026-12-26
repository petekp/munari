// Painted box — the whole device pixels the page draws a box on, in client
// CSS px.
//
// Chrome moves a box to the nearest device pixel before it draws it, and
// Munari's pixel-grid correction does the same for a flat Surface. A scene that
// draws its own geometry from a client rect gets no correction, so it starts
// from this box. The fault: from the rect itself, Genie's window differed from
// the page by up to 15,708 pixels at a handoff at device scale 1.5, and the
// Candidates dissolve by 540 (gate:handoff-fidelity patched to 1.5, m2, Chrome
// 159, 2026-12-25).
import { roundDevicePx } from '@petepetrash/munari/advanced'

export interface PaintedBox {
  left: number
  top: number
  width: number
  height: number
}

export function paintedBox({ left, top, width, height }: PaintedBox): PaintedBox {
  const dpr = window.devicePixelRatio || 1
  const painted = (length: number) => roundDevicePx(length * dpr) / dpr
  return { left: painted(left), top: painted(top), width: painted(width), height: painted(height) }
}
