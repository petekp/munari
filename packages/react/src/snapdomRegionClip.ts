// Region clip — the page rectangle the input-region rasterizer captures around
// a field, whether it lies inside the root's box, and the canvas pixels the
// field covers. Clip coordinates are page pixels: a viewport rect plus the
// window's scroll.
//
// The rasterizer owns when it clips and what it does with the capture.

import type { CaptureRegionOptions } from './snapdomRegionContract'

type RegionClip = NonNullable<CaptureRegionOptions['clip']>

// 4 CSS px focus-ring margin (docs/performance-diagnosis.md).
const REGION_PADDING = 4
// CPU capture includes one extra CSS pixel beyond the measured focus ring (decisions.md #62).
export const CPU_REGION_PADDING = REGION_PADDING + 1

export const regionClip = (rect: DOMRect, cpuStorage: boolean | null): RegionClip => {
  const padding = cpuStorage ? CPU_REGION_PADDING : REGION_PADDING
  return {
    x: Math.floor(rect.x + scrollX - padding),
    y: Math.floor(rect.y + scrollY - padding),
    width: Math.ceil(rect.right + scrollX + padding) - Math.floor(rect.x + scrollX - padding),
    height: Math.ceil(rect.bottom + scrollY + padding) - Math.floor(rect.y + scrollY - padding),
  }
}

export const clipFitsRoot = (clip: RegionClip, box: DOMRect) =>
  clip.x >= box.x + scrollX && clip.y >= box.y + scrollY
    && clip.x + clip.width <= box.right + scrollX && clip.y + clip.height <= box.bottom + scrollY

export interface FieldPixels {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** The canvas pixels a field covers in its root's capture: the rasterizer copies them and the text painter repaints them. */
export const fieldPixels = (
  field: DOMRectReadOnly,
  root: DOMRectReadOnly,
  { scrollX, scrollY }: Pick<Window, 'scrollX' | 'scrollY'>,
  scaleX: number,
  scaleY: number,
): FieldPixels => ({
  left: (Math.floor(field.x + scrollX) - root.x - scrollX) * scaleX,
  top: (Math.floor(field.y + scrollY) - root.y - scrollY) * scaleY,
  width: (Math.ceil(field.right + scrollX) - Math.floor(field.x + scrollX)) * scaleX,
  height: (Math.ceil(field.bottom + scrollY) - Math.floor(field.y + scrollY)) * scaleY,
})
