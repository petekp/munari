// Paint stage export — composites the retained 2D raster canvas and active
// WebGPU scene canvas (or flattened shape fallback when WebGPU is absent)
// into a PNG data URL.

import { flattenShapeToCanvas } from './paintRaster'
import type { PaintShape } from './paintTypes'

function findWebGpuCanvas(stageEl: HTMLElement): HTMLCanvasElement | null {
  const candidates = stageEl.querySelectorAll<HTMLCanvasElement>(
    'canvas:not(.mp-raster-canvas):not(.mp-shape-ink-canvas)',
  )
  for (const c of candidates) {
    if (getComputedStyle(c).display === 'none') continue
    if (getComputedStyle(c).zIndex === '10' && c.width > 0 && c.height > 0) return c
  }
  return null
}

export interface FloatingExportLayer {
  readonly canvas: HTMLCanvasElement
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export function floatingExportLayer(
  canvas: HTMLCanvasElement | null,
  selection: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null,
): FloatingExportLayer | null {
  return canvas && selection
    ? { canvas, x: selection.x, y: selection.y, width: selection.width, height: selection.height }
    : null
}

export function exportStagePng(
  raster: HTMLCanvasElement | null,
  docEl: HTMLElement | null,
  stageEl: HTMLElement | null,
  shapes: readonly PaintShape[],
  getInkCanvas: (shapeId: string) => HTMLCanvasElement | null,
  allShapesPresented: boolean,
  floating: FloatingExportLayer | null,
): string | null {
  if (!raster || !docEl || !stageEl) return null
  const out = document.createElement('canvas')
  out.width = raster.width
  out.height = raster.height
  const octx = out.getContext('2d')
  if (!octx) return null
  octx.drawImage(raster, 0, 0)
  if (floating) {
    octx.drawImage(floating.canvas, floating.x, floating.y, floating.width, floating.height)
  }

  const gpuCanvas = allShapesPresented ? findWebGpuCanvas(stageEl) : null
  if (gpuCanvas) {
    const docRect = docEl.getBoundingClientRect()
    const gpuRect = gpuCanvas.getBoundingClientRect()
    if (gpuRect.width > 0 && gpuRect.height > 0) {
      const scaleX = gpuCanvas.width / gpuRect.width
      const scaleY = gpuCanvas.height / gpuRect.height
      const sx = (docRect.left - gpuRect.left) * scaleX
      const sy = (docRect.top - gpuRect.top) * scaleY
      const sw = docRect.width * scaleX
      const sh = docRect.height * scaleY
      octx.drawImage(gpuCanvas, sx, sy, sw, sh, 0, 0, out.width, out.height)
      return out.toDataURL('image/png')
    }
  }

  for (const shape of shapes) {
    flattenShapeToCanvas(octx, shape, getInkCanvas(shape.id))
  }
  return out.toDataURL('image/png')
}
