// Surface pixel density — compare the displayed image with its actual backing pixels.
// A scaled canvas and a wide quad defeated DPR-only and sphere-diagonal estimates
// in the September 6 sharpness probe. The binding owns these display measurements
// and the canvas pixel ratio that quality levels scale (decisions.md #83).
import { useEffect } from 'react'
import type { CanvasProps } from '@react-three/fiber'
import { watchSurfacePlacement } from './surfacePlacement'
import { useSurfaceDevicePixelRatio } from './surfaceDevicePixelRatio'
import { layoutScale } from '../../lib/layoutScale'
import type { RectLike } from '@munari/core'
import type { SurfaceSize } from './surfaceSourceRuntime'

// ── quality ─────────────────────────────────────────────────────────────

/** A canvas quality level: a share of the screen's pixel ratio. */
export type SurfaceQualityLevel = 'high' | 'medium' | 'low'

/** Quality set field by field. A field left out takes the value of `'high'`. */
export interface SurfaceQualitySettings {
  /**
   * The share of the screen's pixel ratio the canvas draws at, in (0, 1]. It
   * never goes below one pixel per CSS pixel unless the screen has fewer. `dpr`
   * can clamp or replace it.
   */
  readonly renderScale?: number
}

export type SurfaceQuality = SurfaceQualityLevel | SurfaceQualitySettings

// Each level's share of the native ratio (decisions.md #83). On m2 at native
// ratio 2, a fill-bound page took 54% of high's frame time at 0.75 and 28% at 0.5.
const LEVEL_RENDER_SCALE = { high: 1, medium: 0.75, low: 0.5 } as const satisfies Record<SurfaceQualityLevel, number>

function isQualityLevel(quality: SurfaceQuality): quality is SurfaceQualityLevel {
  return quality === 'high' || quality === 'medium' || quality === 'low'
}

/** The render scale `quality` asks for, or null when its `renderScale` is outside (0, 1]. */
export function surfaceQualityRenderScale(quality: SurfaceQuality): number | null {
  if (isQualityLevel(quality)) return LEVEL_RENDER_SCALE[quality]
  const scale = quality.renderScale ?? LEVEL_RENDER_SCALE.high
  return scale > 0 && scale <= 1 ? scale : null
}

// ── canvas pixel ratio ──────────────────────────────────────────────────

/**
 * The ratio the canvas draws at: the native ratio times the render scale,
 * never below one canvas pixel per CSS pixel unless the screen has fewer;
 * then `dpr` clamps it (a number replaces it), then the display scale
 * multiplies (decisions.md #83).
 */
export function surfaceCanvasPixelRatio(dpr: CanvasProps['dpr'], native: number, displayScale: number, renderScale: number): number {
  const scaled = Math.max(Math.min(native, 1), native * renderScale)
  const requested = dpr === undefined ? scaled : Array.isArray(dpr) ? Math.min(dpr[1], Math.max(dpr[0], scaled)) : dpr
  return requested * displayScale
}

export function surfaceCanvasDisplayScale(canvas: HTMLCanvasElement): number {
  if (!canvas.clientWidth || !canvas.clientHeight) return 1
  const rect = canvas.getBoundingClientRect()
  return Math.max(1, rect.width / canvas.clientWidth, rect.height / canvas.clientHeight)
}

/** Number of backing pixels per display pixel along each axis, or 1 for ordinary filtering. */
export function displayPixelBlock(canvas: RectLike, buffer: SurfaceSize, dpr: number): number {
  const block = buffer[0] / (canvas.width * dpr)
  if (!Number.isInteger(block) || block <= 1 || buffer[1] !== canvas.height * dpr * block) return 1
  const aligned = Number.isInteger(canvas.left*dpr) && Number.isInteger(canvas.top*dpr)
  return aligned ? block : 1
}

export function matchedSurfaceDensity(size: SurfaceSize, page: RectLike, canvas: RectLike, buffer: SurfaceSize): number {
  if (size[0] <= 0 || size[1] <= 0 || canvas.width <= 0 || canvas.height <= 0) return 0
  return Math.max(page.width / size[0] * buffer[0] / canvas.width, page.height / size[1] * buffer[1] / canvas.height)
}

/** Keep a display-sized R3F canvas from receiving its container's scale twice. */
export function counterSurfaceCanvasScale(canvas:HTMLCanvasElement) {
 const transform=canvas.style.transform,origin=canvas.style.transformOrigin
 let written=false
 const update=()=>{
  const parent=canvas.parentElement
  if(!parent||!parent.clientWidth||!parent.clientHeight||(transform&&transform!=='none'))return
  const [x,y]=layoutScale(parent,parent.getBoundingClientRect())
  const next=x===1&&y===1?transform:`scale(${1/x}, ${1/y})`
  if(canvas.style.transform===next)return
  canvas.style.transform=next;canvas.style.transformOrigin='0 0';written=true
 }
 return {update,dispose(){if(written){canvas.style.transform=transform;canvas.style.transformOrigin=origin}}}
}

// ── whole canvas pixels ─────────────────────────────────────────────────

// R3F sizes the canvas to the box it measures, and three gives the canvas
// floor(size × ratio) rows. A box 461.7 px tall showed 461 rows stretched
// over 461.7 px, which resampled the scene: 8,138 pixels differed from the
// page at a handoff at device scale 1 (gate:handoff-fidelity, 2026-12-05).
// Rounding R3F's box down to whole canvas pixels makes the size it measures,
// the camera's aspect and the canvas cover the same pixels. The ratio is the
// one the canvas draws at, not the screen's: at quality medium on a device
// scale 2 screen it is 1.5, and a box rounded to half pixels, 700.5 px tall,
// drew 1,050 rows over 1,050.75 (probe:quality-levels MODE=box, 2026-12-06).
// Layout then truncates the box to a 64th: of a CSS px in WebKit, of a device px
// in Chrome. A box rounded to a size with no exact 64th, such as 299.667 px at 3
// in WebKit, fell short of its last row and three dropped it. WebKit stretched
// 66% of sizes from 300 to 1500 px at 3, and Chrome 67% at quality medium on a
// device scale 2 screen and 20% at device scale 1.25 (m2, Chrome 159 with
// --force-device-scale-factor, WebKit 27.2, 2026-12-25). Such a box takes one
// more step and covers its rows. A ratio whose pixels are whole 64ths, such as
// 1 or 2, stays exact. A page zoomed to a ratio Chrome holds as a rounded float,
// such as 1.1, still loses a row at up to 1.2% of sizes, and at 9% of them at 0.67.
// The box stays inside its parent, which keeps it from clipping. A browser
// without CSS round() rejects the value and keeps R3F's 100%.

/** The step layout truncates a box to, in CSS px in WebKit and in device px in Chrome. */
const LAYOUT_STEP = 1 / 64

/** Size R3F's canvas box, the canvas's parent, to whole pixels of the canvas. */
export function snapSurfaceCanvasBox(box: HTMLElement, canvasPixelRatio: number, devicePixelRatio: number): () => void {
  const { width, height } = box.style
  const canvasPixel = 1 / canvasPixelRatio
  const layoutKeepsCanvasPixels = [1, devicePixelRatio].every((scale) => Number.isInteger(canvasPixel * scale / LAYOUT_STEP))
  const largestLayoutStep = LAYOUT_STEP / Math.min(1, devicePixelRatio)
  const spare = layoutKeepsCanvasPixels ? 0 : largestLayoutStep
  const whole = `min(100%, calc(round(down, 100% * ${canvasPixelRatio}, 1px) / ${canvasPixelRatio} + ${spare}px))`
  box.style.width = whole
  box.style.height = whole
  return () => {
    box.style.width = width
    box.style.height = height
  }
}

/**
 * Runs the canvas's display-scale and box-snapping effects while it is mounted:
 * `onDisplayScale` hears the display scale whenever the canvas's placement changes,
 * `onPlacement` hears each placement change, and the canvas's
 * box is sized to whole canvas pixels at `canvasPixelRatio`.
 */
export function useSurfaceCanvasDensity(canvas: HTMLCanvasElement, canvasPixelRatio: number, displaySized: boolean, onDisplayScale: (scale: number) => void, onPlacement: () => void): void {
  useEffect(() => {
    const counter=counterSurfaceCanvasScale(canvas)
    const update = () => { if(displaySized)counter.update(); onDisplayScale(displaySized?1:surfaceCanvasDisplayScale(canvas)) }
    update()
    const stop=watchSurfacePlacement([() => canvas.parentElement], () => { update(); onPlacement() })
    return()=>{stop();counter.dispose()}
  }, [canvas, onDisplayScale, displaySized, onPlacement])
  const devicePixelRatio = useSurfaceDevicePixelRatio()
  useEffect(() => {
    const box = canvas.parentElement
    return box ? snapSurfaceCanvasBox(box, canvasPixelRatio, devicePixelRatio) : undefined
  }, [canvas, canvasPixelRatio, devicePixelRatio])
}
