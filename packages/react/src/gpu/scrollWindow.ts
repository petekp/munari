// Compositor-locked scroll window — bounds WebGPU canvas size to viewport +
// overscan, absolutely positioned inside the scrolling wrapper and moved with
// a CSS transform.
//
// The law: a canvas sized to a multi-thousand-pixel document exceeds GPU
// texture limits, while a `position: fixed` canvas lags 1–2 compositor frames
// behind native scrolling. Windowing to `viewport + 2 * overscan` inside the
// scrolling wrapper keeps DOM and WebGPU in the same compositor scroll layer
// and triggers main-thread re-anchoring only when scroll nears an edge.
//
// Ownership: `@petepetrash/munari/gpu` (`SurfaceCanvas.tsx` drives this per
// scroll/resize/frame).

import type { Box, CanvasInView } from '../primitives/surface/canvasScroll'
import type { ScrollDraw } from './scrollBand'

export interface ScrollWindowState {
  readonly active: boolean
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** What the last frame showed that changes when the canvas moves, though nothing in it moved against the canvas. */
export interface FrameShows {
  /** Something that depends on the canvas's place on the page: the app's own `onFrame`, or a light that stands on the page. */
  readonly place: boolean
  /** A card off the page's plane, or a material that reads where the camera stands. */
  readonly camera: boolean
  /** The frame left out part of the canvas (`scrollBand.ts`), so another has to follow it. */
  readonly partial: boolean
}

export interface CanvasScrollState extends CanvasInView {
  appliedWindow: ScrollWindowState | null
  lastObservedBounds?: Pick<DOMRectReadOnly, 'left' | 'top'>
  shows: FrameShows
  lastDraw?: ScrollDraw
  /** The part of the canvas the next frame may draw alone, or null for all of it. */
  band?: Box | null
}

export interface ScrollWindowResult {
  readonly state: ScrollWindowState
  readonly changed: boolean
}

export function computeScrollWindow(
  wrapper: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  viewW: number,
  viewH: number,
  overscan: number,
  current: ScrollWindowState | null,
): ScrollWindowResult {
  const wrapW = Math.max(1, wrapper.width)
  const wrapH = Math.max(1, wrapper.height)
  if (overscan < 0 || (wrapW <= viewW + 1 && wrapH <= viewH + 1)) {
    const w = Math.max(1, Math.round(wrapW))
    const h = Math.max(1, Math.round(wrapH))
    const state: ScrollWindowState = { active: false, x: 0, y: 0, width: w, height: h }
    const changed =
      !current || current.active || Math.abs(current.width - w) >= 1 || Math.abs(current.height - h) >= 1
    return { state, changed }
  }

  const pad = Math.max(0, Math.round(overscan))
  const ceilW = Math.ceil(wrapW)
  const ceilH = Math.ceil(wrapH)
  const targetW = Math.max(1, Math.min(ceilW, Math.ceil(viewW + pad * 2)))
  const targetH = Math.max(1, Math.min(ceilH, Math.ceil(viewH + pad * 2)))
  const visLeft = -wrapper.left
  const visTop = -wrapper.top
  const visRight = viewW - wrapper.left
  const visBottom = viewH - wrapper.top
  // Re-anchor once the viewport comes within half the overscan of the canvas
  // edge, at most 160 px (decisions.md #86).
  const margin = Math.min(Math.floor(pad * 0.5), 160)

  if (current && current.active && current.width === targetW && current.height === targetH) {
    const needLeft = Math.max(0, visLeft - margin)
    const needTop = Math.max(0, visTop - margin)
    const needRight = Math.min(ceilW, visRight + margin)
    const needBottom = Math.min(ceilH, visBottom + margin)
    if (
      current.x <= needLeft &&
      current.x + current.width >= needRight &&
      current.y <= needTop &&
      current.y + current.height >= needBottom
    ) {
      return { state: current, changed: false }
    }
  }

  const x = Math.max(0, Math.min(Math.max(0, ceilW - targetW), Math.round(visLeft - pad)))
  const y = Math.max(0, Math.min(Math.max(0, ceilH - targetH), Math.round(visTop - pad)))
  const state: ScrollWindowState = { active: true, x, y, width: targetW, height: targetH }
  const changed =
    !current ||
    !current.active ||
    current.x !== x ||
    current.y !== y ||
    current.width !== targetW ||
    current.height !== targetH
  return { state, changed }
}
