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
 * Canvas style without `opacity`, `visibility` and `pointerEvents`, which
 * `SurfaceCanvas` sets itself.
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
  /** A name for a Surface outside the canvas to pass as `canvasId`. */
  id?: SurfaceCanvasId
  /**
   * When the canvas draws. Default `'demand'`: a frame runs only after
   * something calls R3F's `invalidate()`. Captures, Surface motion, lights,
   * resizes and handoffs ask for their own frames. For your own animation, call
   * `invalidate()` while it moves, and take the time step from
   * `useCanvasFrame`, because `useFrame`'s first `delta` after a pause covers
   * the whole pause. `'always'` draws on every display refresh.
   */
  frameloop?: CanvasProps['frameloop']
  /**
   * Parameters for the `WebGPURenderer` this Canvas creates, such as
   * `alpha`, `antialias`, or `forceWebGL`.
   */
  gl?: Omit<WebGPURendererParameters, 'canvas'>
  /**
   * Options for the camera this Canvas creates, or a camera of your own. The
   * default is a perspective camera at `[0, 0, 5]` with a 42 degree `fov`,
   * the angle `/gpu` starts with.
   */
  camera?: CanvasProps['camera']
  children?: ReactNode
  style?: SurfaceCanvasStyle
  /**
   * `scene` (default) takes pointer input over the whole canvas. `surfaces`
   * takes it only over Surface meshes and lets the rest reach the page.
   */
  pointerMode?: 'scene' | 'surfaces'
  /**
   * Fiber's shadow setting, without `'soft'`: Three 0.186 removed
   * `PCFSoftShadowMap`, so `true` means `PCFShadowMap`.
   */
  shadows?: Exclude<CanvasProps['shadows'], 'soft'>
  /** Shown while the renderer starts, and when it cannot be created or is lost. */
  fallback?: ReactNode
  /**
   * Called when the GPU is lost and the Surfaces have been sent back to the
   * page. The canvas then remounts its children on a new renderer, so state
   * tied to the old one is gone. It does not try again when the lost renderer
   * was itself a replacement less than 10 s old.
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
   * How many pixels the canvas draws, as a share of the screen's pixel ratio:
   * `'high'` 1 (the default), `'medium'` 0.75, `'low'` 0.5, or `{ renderScale
   * }` in (0, 1]. It never goes below one pixel per CSS pixel unless the screen
   * has fewer. A `dpr` range then clamps the result, and a numeric `dpr`
   * replaces it. A change does not remount the canvas.
   */
  quality?: SurfaceQuality
  /**
   * What this canvas does when only a software GPU, such as SwiftShader, is
   * available.
   * - `'page'` (default): keep every Surface on the page, and start no
   *   renderer.
   * - `'allow'`: start the renderer, for CI and tests.
   */
  softwareRendering?: SurfaceSoftwareRendering
}
