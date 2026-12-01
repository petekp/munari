// Surface root props — what an author passes to `Surface` and `Surface.Root`:
// the intent (`inScene`), identity, finish, loading, and the view callbacks.
// Types only; `Surface.tsx` owns the behavior they configure.
import type { ReactNode } from 'react'
import type { SurfaceIdentityProps } from './SurfaceRoot'
import type { SurfaceFinish } from './surfaceFinish'
import type { SurfaceViewPresentation, SurfaceViewDestination } from './surfaceStatus'

export interface SurfaceControls {
  onPresentationChange?: (presentation: SurfaceViewPresentation) => void
  onMotionComplete?: (destination: SurfaceViewDestination) => void
  /**
   * Fired when content freezes on entering the scene or thaws on returning to
   * the page. CSS/WAAPI motion freezes automatically; stop custom rAF/timers/video
   * here. Never fires when every part is `live` and the engine is HTML-in-canvas
   * (`useFreezeSurface` reads the same state).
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
