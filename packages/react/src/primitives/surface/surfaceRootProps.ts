// Surface root props — what an author passes to `Surface`, `Surface.Root`,
// `Surface.Scene` and `SceneSurface`: the intent (`inScene`), identity, finish,
// loading, and the view callbacks.
// Types only; `Surface.tsx` owns the behavior they configure.
import type { ReactNode } from 'react'
import type { SurfaceIdentityProps } from './SurfaceRoot'
import type { SurfaceEdgeLight } from './edgeLightLaw'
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
   * Light along the content's rounded outline in the scene, from the canvas's
   * `lighting` key: a thin line, a glow inside it and a glow on what is behind.
   * It follows the content's CSS `border-radius` as of the last capture, over
   * the page's own look, a `finish` or your own material. `{}` is the default
   * look. The page copy has no light, so it fades in after the lift and out
   * before the landing.
   *
   * A mesh with its own `geometry`, or a material that moves its vertices, gets
   * no outer glow. Give what lies behind the content a `renderOrder` at least 1
   * lower, or it can cover the outer glow. A translucent object behind an
   * `alpha="opaque"` mesh always does. An orthographic camera gets no light.
   */
  edgeLight?: SurfaceEdgeLight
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
  /** See `SurfaceRootProps.edgeLight`. */
  edgeLight?: SurfaceEdgeLight
}

export interface SceneSurfaceProps { children: ReactNode; size: SurfaceSize; name?: string; live?: boolean; finish?: SurfaceFinish; edgeLight?: SurfaceEdgeLight }
