// A Surface.View's layout — the box the author places, the part of the paint
// it shows and the inverse that belongs to that same draw. CSS pixels in the
// destination need not have the same density, or aspect, as the source.

import {
  fitSurfaceView, resolveRadii, SURFACE_ANCHOR_ATTRIBUTE, surfaceViewRegion,
  type DomPaintReceipt, type SourceUvRect,
} from '@munari/core'
import { placeOnCanvas, samePlace, type PlaceOnCanvas } from './canvasScroll'
import type { SurfaceViewProps } from './surfaceViewProps'
import { watchSurfacePlacement } from './surfacePlacement'

export type ViewOptions = Pick<SurfaceViewProps, 'from' | 'through' | 'fit' | 'pointerEvents' | 'renderOrder'>

function corners(style: CSSStyleDeclaration): [string, string, string, string] {
  return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius]
}

export interface ViewClip {
  readonly opacity: number
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

// The drawing canvas already inherits its own ancestors' opacity and clips.
// Only the part of the path between the view and that canvas is missing.
function viewClip(box: HTMLElement, container: HTMLElement | null, style: CSSStyleDeclaration): ViewClip {
  let opacity = Number(style.opacity)
  let left = -Infinity, right = Infinity, top = -Infinity, bottom = Infinity
  for (let parent = box.parentElement; parent && parent !== container; parent = parent.parentElement) {
    const css = getComputedStyle(parent)
    opacity *= Number(css.opacity)
    const clipX = css.overflowX !== 'visible'
    const clipY = css.overflowY !== 'visible'
    if (!clipX && !clipY) continue
    const rect = parent.getBoundingClientRect()
    if (clipX) {
      const scale = rect.width / Math.max(1, parent.offsetWidth)
      left = Math.max(left, rect.left + parent.clientLeft * scale)
      right = Math.min(right, rect.left + (parent.clientLeft + parent.clientWidth) * scale)
    }
    if (clipY) {
      const scale = rect.height / Math.max(1, parent.offsetHeight)
      top = Math.max(top, rect.top + parent.clientTop * scale)
      bottom = Math.min(bottom, rect.top + (parent.clientTop + parent.clientHeight) * scale)
    }
  }
  return { opacity, left, right, top, bottom }
}

export function watchView(box: HTMLElement, changed: () => void, container: () => HTMLElement | null) {
  return watchSurfacePlacement([() => box], changed, () => {
    const style = getComputedStyle(box)
    const { opacity, left, top, right, bottom } = viewClip(box, container(), style)
    return [style.visibility, opacity, left, top, right, bottom, ...corners(style)].join(' ')
  }, true)
}

// A paint can outlive a reflow. Preserve the point within the named control
// that was drawn, instead of pressing what has occupied its old position.
function livePoint(paint: DomPaintReceipt, root: HTMLElement, u: number, v: number) {
  const { anchors } = paint
  if (anchors.status !== 'measured') return { u, v }
  let nearest: SourceUvRect | undefined
  let name = ''
  for (const key of Object.keys(anchors.boxes)) {
    const box = anchors.boxes[key]
    if (!box || u < box.uMin || v < box.vMin || u >= box.uMax || v >= box.vMax) continue
    if (nearest && nearest.cssWidth * nearest.cssHeight <= box.cssWidth * box.cssHeight) continue
    nearest = box
    name = key
  }
  if (!nearest) return { u, v }
  const node = root.querySelector(`[${SURFACE_ANCHOR_ATTRIBUTE}="${CSS.escape(name)}"]`)
  const rect = node?.getBoundingClientRect()
  const full = root.getBoundingClientRect()
  if (!rect?.width || !rect.height || !full.width || !full.height) return null
  const x = (u - nearest.uMin) / (nearest.uMax - nearest.uMin)
  const y = (nearest.vMax - v) / (nearest.vMax - nearest.vMin)
  return {
    u: (rect.left - full.left + rect.width * x) / full.width,
    v: 1 - (rect.top - full.top + rect.height * y) / full.height,
  }
}

export function placeView(
  paint: DomPaintReceipt, root: HTMLElement, box: HTMLElement, bounds: DOMRectReadOnly, options: ViewOptions, canvas: HTMLCanvasElement,
) {
  const region = surfaceViewRegion(paint, options.from, options.through)
  if (!region) return null
  const ratio = `${region.cssWidth} / ${region.cssHeight}`
  if (box.style.getPropertyValue('--munari-view-ratio') !== ratio) box.style.setProperty('--munari-view-ratio', ratio)
  const fit = fitSurfaceView(region, bounds.width, bounds.height, options.fit ?? 'contain')
  if (!fit) return null
  const style = getComputedStyle(box)
  const clip = viewClip(box, canvas.parentElement, style)
  if (style.visibility !== 'visible' || clip.opacity === 0 || !box.checkVisibility({ opacityProperty: true })) return null
  const { width, height, uMin, vMin, uMax, vMax } = fit
  const left = bounds.left + (bounds.width - width) / 2
  const top = bounds.top + (bounds.height - height) / 2
  const x0 = Math.max(0, (clip.left - left) / width)
  const x1 = Math.min(1, (clip.right - left) / width)
  const y0 = Math.max(0, (clip.top - top) / height)
  const y1 = Math.min(1, (clip.bottom - top) / height)
  const canvasBox = canvas.getBoundingClientRect()
  const clippedX = x1 <= x0 || left + x0 * width >= Math.min(canvasBox.right, window.innerWidth) || left + x1 * width <= Math.max(canvasBox.left, 0)
  const clippedY = y1 <= y0 || top + y0 * height >= Math.min(canvasBox.bottom, window.innerHeight) || top + y1 * height <= Math.max(canvasBox.top, 0)
  if (clippedX || clippedY) return null
  const scale = box.offsetWidth > 0 ? bounds.width / box.offsetWidth : 1
  const radii = resolveRadii(corners(style), width / scale, height / scale)
  for (const [index, radius] of radii.entries()) radii[index] = radius * scale
  return {
    ...fit, opacity: clip.opacity, clip: [x0, 1 - y1, x1, 1 - y0] as const, radii, size: [width, height] as const,
    place: [...placeOnCanvas(bounds, canvasBox), x0 * width, y0 * height, x1 * width, y1 * height, ...radii],
    sourcePoint: (u: number, v: number) => livePoint(paint, root, uMin + (uMax - uMin) * u, vMin + (vMax - vMin) * v),
  }
}

/** Where a view stands on the canvas with its clip and corners, in CSS px, and how opaque it is. */
type ViewPicture = { readonly place: PlaceOnCanvas; readonly opacity: number } | null

/** Whether two placements of a view put the same picture on the canvas. Null is a view that shows nothing. */
export function samePicture(a: ViewPicture, b: ViewPicture): boolean {
  return a && b ? a.opacity === b.opacity && samePlace(a.place, b.place) : a === b
}
