// FrameSurface gate sources — striped 64×16 canvases published through
// createCanvasFrameSource, and a count of how often FrameSurface's origin
// check reads each one.
import { createCanvasFrameSource, type CanvasFrameSource, type FrameOrigin, type FrameSource } from '@petepetrash/munari/advanced'

import type { RGB } from './frameSurfaceHelpers'

// FrameSurface's origin check copies one texel of the source canvas into a
// 1×1 texture on the renderer's device or context (decisions/surface.md #70).
// The runner counts those copies on each canvas marked with
// `data-origin-checks` (run.mjs). A source that declares 'same' origin must
// never be checked. The tainted stage's source omits `origin`, so it must be
// checked at creation and at each of its three publishes: a clean one, the
// tainting one and the one after its resize.
export const TAINTED_SOURCE_READS = 4
export const readsOf = (sources: readonly CanvasFrameSource[]) =>
  sources.reduce((total, { canvas }) => total + Number(canvas.dataset.originChecks ?? 0), 0)

export interface TestSource {
  source: CanvasFrameSource
  paint(colors: readonly RGB[]): void
}

export function makeSource(initial: readonly RGB[], origin?: FrameOrigin): TestSource {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 16
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('frame-surface gate: no 2D context for a source canvas')
  const paint = (colors: readonly RGB[]) => {
    colors.forEach(([r, g, b], index) => {
      context.fillStyle = `rgb(${r} ${g} ${b})`
      const stripeWidth = canvas.width / colors.length
      context.fillRect(index * stripeWidth, 0, stripeWidth, canvas.height)
    })
  }
  paint(initial)
  canvas.dataset.originChecks = '0'
  return {
    source: createCanvasFrameSource(canvas, origin ? { premultiplyAlpha: false, origin } : { premultiplyAlpha: false }),
    paint,
  }
}

// A custom producer that leaves `origin` out, which FrameSurface must treat
// as 'unknown'.
export const withoutOrigin = (source: CanvasFrameSource): FrameSource => ({
  canvas: source.canvas,
  format: source.format,
  currentFrame: () => source.currentFrame(),
  subscribe: (subscriber) => source.subscribe(subscriber),
})
