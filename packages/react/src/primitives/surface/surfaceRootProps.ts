// Surface root props — what an author passes to `Surface`, `Surface.Root`,
// `Surface.Scene` and `SceneSurface`: the intent (`inScene`), identity, finish,
// loading, and the view callbacks.
// Types only; `Surface.tsx` owns the behavior they configure.
import type { ReactNode } from 'react'
import type { SurfaceIdentityProps } from './SurfaceRoot'
import type { SurfaceFinish } from './surfaceFinish'
import type { SurfaceViewPresentation, SurfaceViewDestination } from './surfaceStatus'
import type { SurfaceHandle } from './surfaceHandle'
import type { SurfaceResolution, SurfaceSize } from './surfaceSourceRuntime'
import type { SurfaceLiveFallback } from './surfaceSupport'

export interface SurfaceControls {
  onPresentationChange?: (presentation: SurfaceViewPresentation) => void
  onMotionComplete?: (destination: SurfaceViewDestination) => void
  /**
   * Fired with `true` at the lift's first frame, before the capture, and with
   * `false` when the page holds the content again, including after an
   * abandoned lift. Content whose every part is `live` thaws at the canvas's
   * first presentation instead. CSS and Web Animations motion freezes on its
   * own; stop a custom animation-frame loop, timer or video here
   * (decisions.md #67). `useFreezeSurface` reads the same state.
   */
  onFreezeChange?: (frozen: boolean) => void
  onReady?: () => void
  onError?: (error: Error) => void
}

export type SurfaceRootProps = SurfaceControls & SurfaceIdentityProps & {
  inScene: boolean
  canvasId?: string
  /**
   * The physical finish the Surface's mesh wears in the scene, lit by its
   * SurfaceCanvas's `lighting`. A finish with a `color` paints the body:
   * Munari writes it as `--munari-body` on the page copy and `transparent`
   * in the capture, so content styled `background: var(--munari-body, …)`
   * shows the color on the page and the lit body in the scene. A
   * Surface.Mesh with its own `material` ignores the finish.
   */
  finish?: SurfaceFinish
  /**
   * When the Surface prepares its scene presentation. `'eager'` (default)
   * prepares at mount. `'lazy'` waits until its page presentation comes
   * within half a viewport of the viewport, and until then does not hold an
   * enclosing `<Loading>`, as a lazy image does not hold the page's `load`.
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
   * What happens when `live` is set on an engine whose `honorsSurfaceLive` is `false` (snapDOM):
   * - `'freeze'` (default): stay in the scene using quiet mutation captures (decisions.md #64).
   * - `'page'`: stay on native page DOM so animations/videos keep running natively.
   */
  liveFallback?: SurfaceLiveFallback
}

export type SceneSurfaceRootProps = SurfaceControls & SurfaceIdentityProps & {
  children: ReactNode
  canvasId?: string
  /** The finish the mesh wears; see `SurfaceRootProps.finish`. Scene-only content paints its own body. */
  finish?: SurfaceFinish
}

export interface SceneSurfaceProps { children: ReactNode; size: SurfaceSize; name?: string; live?: boolean; finish?: SurfaceFinish }
