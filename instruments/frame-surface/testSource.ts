// FrameSurface gate sources — striped 64×16 canvases published through
// createCanvasFrameSource, and a count of how often FrameSurface's origin
// check reads each one.
import { createCanvasFrameSource, type CanvasFrameSource, type FrameOrigin, type FrameSource } from '@petepetrash/munari/advanced'

import type { RGB } from './frameSurfaceHelpers'

// FrameSurface's origin check draws the source canvas into a private 2D
// canvas and reads it back (decisions/surface.md #70). The page counts those
// reads per source canvas. A source that declares 'same' origin must never be
// read. The tainted stage's source omits `origin`, so it must be read at
// creation, at its tainting publish and at the publish after its resize.
const sourceReads = new Map<HTMLCanvasElement, number>()
export const TAINTED_SOURCE_READS = 3
interface DrawImage {
  (this: CanvasRenderingContext2D, image: CanvasImageSource, ...placement: number[]): void
}
const drawImage: DrawImage = CanvasRenderingContext2D.prototype.drawImage
CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, image: CanvasImageSource, ...placement: number[]) {
  if (image instanceof HTMLCanvasElement) {
    const reads = sourceReads.get(image)
    if (reads !== undefined) sourceReads.set(image, reads + 1)
  }
  drawImage.call(this, image, ...placement)
}
export const readsOf = (sources: readonly CanvasFrameSource[]) =>
  sources.reduce((total, { canvas }) => total + (sourceReads.get(canvas) ?? 0), 0)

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
  sourceReads.set(canvas, 0)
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
