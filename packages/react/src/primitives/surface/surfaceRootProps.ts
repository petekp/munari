// Surface root props — what an author passes to `Surface`, `Surface.Root`,
// `Surface.Scene` and `SceneSurface`: the intent (`inScene`), identity, finish,
// loading, and the view callbacks.
// Types only; `Surface.tsx` owns the behavior they configure.
import type { ReactNode } from 'react'
import type { SurfaceIdentityProps } from './SurfaceRoot'
import type { SurfaceEffectList } from './surfaceEffect'
import type { SurfaceFinish } from './surfaceFinish'
import type { SurfaceViewPresentation, SurfaceViewDestination } from './surfaceStatus'
import type { SurfaceHandle } from './surfaceHandle'
import type { SurfaceResolution, SurfaceSize } from './surfaceSourceRuntime'
import type { SurfaceLiveFallback } from './surfaceSupport'

export interface SurfaceControls {
  onPresentationChange?: (presentation: SurfaceViewPresentation) => void
  onMotionComplete?: (destination: SurfaceViewDestination) => void
  /**
   * Called with `true` when the content freezes for the scene, and with `false`
   * when it runs again, on the page or because every part is `live` and the
   * scene has shown it. CSS and Web Animations freeze on their own. Stop your
   * own animation loop, timer or video here (decisions.md #67).
   * `useFreezeSurface` reads the same state.
   */
  onFreezeChange?: (frozen: boolean) => void
  onReady?: () => void
  onError?: (error: Error) => void
}

export type SurfaceRootProps = SurfaceControls & SurfaceIdentityProps & {
  inScene: boolean
  canvasId?: string
  /**
   * The finish the Surface's mesh wears in the scene, lit by the canvas's
   * `lighting`. When it has a `color`, style the content `background:
   * var(--munari-body)`: that is the color on the page, and clear in the
   * capture so the lit body shows. A `Surface.Mesh` with its own `material`
   * ignores the finish.
   */
  finish?: SurfaceFinish
  /**
   * What the Surface draws beside its content in the scene, such as
   * `effects={[edgeLight()]}`: the library's own effects and those you make with
   * `defineSurfaceEffect`, over the page's look, a `finish` or your own material.
   * One effect of each kind draws, and a later entry replaces an earlier one of
   * its kind.
   */
  effects?: SurfaceEffectList
  /**
   * When the Surface prepares for the scene. `'eager'` (default) does it at
   * mount. `'lazy'` waits until the content comes within half a viewport of the
   * screen, and does not hold an enclosing `<Loading>` before then.
   */
  loading?: 'eager' | 'lazy'
  children: ReactNode
}

export interface SurfaceSceneProps { children: ReactNode; surface?: SurfaceHandle }

export type SurfaceProps = SurfaceRootProps & {
  size?: SurfaceSize
  resolution?: SurfaceResolution
  /** See `SurfaceHTMLProps.live`. */
  live?: boolean
  /**
   * What `live` does on an engine that cannot follow every paint (snapDOM).
   * - `'freeze'` (default): draw in the scene. A change the user did not make
   *   may not show until `useSurfaceRefresh()` (decisions.md #64).
   * - `'page'`: keep the content on the page, where animations and video play.
   */
  liveFallback?: SurfaceLiveFallback
}

export type SceneSurfaceRootProps = SurfaceControls & SurfaceIdentityProps & {
  children: ReactNode
  canvasId?: string
  /**
   * The finish the mesh wears; see `SurfaceRootProps.finish`. This content
   * never shows on the page, so it paints its own body.
   */
  finish?: SurfaceFinish
  /** See `SurfaceRootProps.effects`. */
  effects?: SurfaceEffectList
}

export interface SceneSurfaceProps { children: ReactNode; size: SurfaceSize; name?: string; live?: boolean; finish?: SurfaceFinish; effects?: SurfaceEffectList }
