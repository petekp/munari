// Paint stage export — composites the retained 2D raster canvas and active
// WebGPU scene canvas (or fallback shapes) into a PNG data URL.

import { flattenShapeToCanvas } from './paintRaster'
import type { PaintShape } from './paintTypes'

export function exportStagePng(
  raster: HTMLCanvasElement | null,
  docEl: HTMLElement | null,
  stageEl: HTMLElement | null,
  shapes: readonly PaintShape[],
  getInkCanvas: (shapeId: string) => HTMLCanvasElement | null,
): string | null {
  if (!raster || !docEl || !stageEl) return null
  const out = document.createElement('canvas')
  out.width = raster.width
  out.height = raster.height
  const octx = out.getContext('2d')
  if (!octx) return null
  octx.drawImage(raster, 0, 0)

  const gpuCanvas = stageEl.querySelector('canvas[style*="z-index: 10"], canvas')
  if (gpuCanvas instanceof HTMLCanvasElement && gpuCanvas !== raster) {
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
  // Fallback when no WebGPU canvas is active (keep baseline noop until Commit 2).
  void shapes
  void getInkCanvas
  void flattenShapeToCanvas
  return out.toDataURL('image/png')
}
