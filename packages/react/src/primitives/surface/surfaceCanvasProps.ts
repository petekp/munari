// SurfaceCanvas props — the options the three.js `SurfaceCanvas` takes.
//
// `SurfaceCanvas.tsx` owns what each option does; this module owns their
// types and documentation, and `SurfaceCanvas.tsx` re-exports both types.

import type { CSSProperties, ReactNode } from 'react'
import type { CanvasProps } from '@react-three/fiber'
import type { WebGPURendererParameters } from 'three/webgpu'
import type { SurfaceCanvasId } from './surfaceHostRegistry'
import type { SurfaceQuality } from './surfacePixelDensity'
import type { SurfaceSoftwareRendering } from './surfaceSupport'
import type { SurfaceLighting } from './surfaceLight'

/**
 * Canvas style, minus the fields the host reserves.
 *
 * These three are not stylistic preferences here — they are the mechanism
 * the warm-up law forbids using per-Surface, and the mechanism the pointer
 * gate drives. A caller who sets them is describing a Surface-level
 * behavior in a Canvas-level place, and the type says so rather than
 * letting the two fight at runtime.
 */
export type SurfaceCanvasStyle = Omit<
  CSSProperties,
  'opacity' | 'visibility' | 'pointerEvents'
>

// The reserved style fields, as a runtime list for the development check.
// The type above catches an authored literal; this catches a spread style
// object, which is how a real application usually gets here.
export const RESERVED_STYLE = ['opacity', 'visibility', 'pointerEvents'] as const

export interface SurfaceCanvasProps
  extends Omit<CanvasProps, 'children' | 'fallback' | 'style' | 'gl' | 'flat' | 'shadows'> {
  /** Names this host for a page-side `Surface canvasId={…}`. */
  id?: SurfaceCanvasId
  /**
   * When the canvas draws. Default `'demand'`: a frame runs only after
   * something calls R3F's `invalidate()`. Captures, Surface motion, lights,
   * resizes and handoffs request their own frames. An animation in `useFrame`
   * calls `invalidate()` while it moves and clamps `delta`, because the
   * first frame after a pause carries the whole pause. `'always'` draws on
   * every display refresh, for a scene that never stops moving.
   */
  frameloop?: CanvasProps['frameloop']
  /**
   * Parameters for the `WebGPURenderer` this Canvas creates, such as
   * `alpha`, `antialias`, or `forceWebGL`.
   */
  gl?: Omit<WebGPURendererParameters, 'canvas'>
  children?: ReactNode
  style?: SurfaceCanvasStyle
  /**
   * `scene` keeps ordinary R3F input over the full canvas. `surfaces` makes
   * an overlay canvas transparent except over registered Surface meshes.
   */
  pointerMode?: 'scene' | 'surfaces'
  /**
   * Fiber's shadow setting, without `'soft'`: Three 0.186 removed
   * `PCFSoftShadowMap`, so `true` means `PCFShadowMap`.
   */
  shadows?: Exclude<CanvasProps['shadows'], 'soft'>
  /** Shown instead of the scene when the renderer cannot be created or is lost. */
  fallback?: ReactNode
  /**
   * Called when the GPU is lost, after every Surface on this Canvas has
   * returned to the page. Scene state tied to the lost renderer ends here:
   * the Canvas then remounts its children on a new renderer, unless the
   * lost one was itself a replacement created under 10 s earlier.
   */
  onRendererLost?: () => void
  /**
   * How the Surface finishes on this canvas are lit. Default `studio`: the
   * studio key, rim and environments. `none` lights finishes with the
   * scene's own lights and `scene.environment`. Only finish materials
   * see the rig's lights.
   */
  lighting?: SurfaceLighting
  /**
   * How many pixels the canvas draws, as a share of the screen's native pixel
   * ratio: `'high'` 1 (the default), `'medium'` 0.75, `'low'` 0.5, or
   * `{ renderScale }` in (0, 1]. The canvas never draws below one pixel per
   * CSS pixel unless the screen itself has fewer. A `dpr` range then clamps
   * the result, and a numeric `dpr` replaces it. A change resizes the drawing
   * buffer without remounting. `'auto'` captures that match the canvas
   * follow the new ratio; one placed in perspective follows once the scene
   * has drawn about 20 frames.
   */
  quality?: SurfaceQuality
  /**
   * What this canvas does when only a software/fallback GPU is available (e.g. SwiftShader):
   * - `'page'` (default): keep every Surface on retained page HTML without starting a software renderer.
   * - `'allow'`: start the renderer anyway (for software CI runners and tests).
   */
  softwareRendering?: SurfaceSoftwareRendering
}
