// Surface HTML context & support helpers — extracted from `Surface.tsx` to keep
// per-module token size bounded while sharing the HTML part props and live
// fallback gate between `Surface` and `SceneSurface`.

import { createContext, use, useLayoutEffect, type CSSProperties, type ReactNode } from 'react'
import { captureEngine, type SurfaceChrome, type SurfacePartId } from '@munari/core'
import type { PageTarget } from '../pageTarget'
import type { CustomProperties } from './surfaceBodyColor'
import { SurfaceRootContext } from './surfaceContext'
import type { surfaceStoreOf, SurfaceHandle } from './surfaceHandle'
import type { SurfaceResolution, SurfaceSize } from './surfaceSourceRuntime'
import { LIVE_FALLBACK_PAGE_REASON, type SurfaceLiveFallback } from './surfaceSupport'

export type SurfaceHTMLProps = {
  children: ReactNode
  part?: SurfacePartId
  resolution?: SurfaceResolution
  /**
   * Follow unsolicited DOM/CSS changes — an animation, clock, video, or external
   * prop update after mount. Without `live`, both engines follow user input,
   * layout, fonts, images, transition ends, and `useSurfaceRefresh()`, and
   * freeze CSS/Web Animations while in the scene (see `onFreezeChange`). With
   * `live`, HTML-in-canvas accepts every compositor paint. snapDOM ignores
   * `live`, because each of its captures is a full raster. Default `false`.
   */
  live?: boolean
  /**
   * What happens when `live` is set on an engine whose `honorsSurfaceLive` is `false` (snapDOM):
   * - `'freeze'` (default): stay in the scene using quiet mutation captures (decisions.md #64).
   * - `'page'`: stay on native page DOM so animations/videos keep running natively.
   */
  liveFallback?: SurfaceLiveFallback
  onChrome?: (chrome: SurfaceChrome) => void
  target?: PageTarget
  pageClassName?: string
  /** Use a span for content in a paragraph. The source remains one unbroken box. */
  as?: 'div' | 'span'
  /** Reflow removes the page slot only after a proven canvas draw. */
  layout?: 'preserve' | 'reflow'
  pageStyle?: Omit<CSSProperties, 'visibility' | 'pointerEvents' | 'display' | 'willChange' | 'translate'> & CustomProperties
} & ({ hidden?: false; size?: SurfaceSize } | { hidden: boolean; size: SurfaceSize })

export type SceneSurfaceHTMLProps = {
  part?: SurfacePartId
  size: SurfaceSize
  resolution?: SurfaceResolution
  /** See `SurfaceHTMLProps.live`. */
  live?: boolean
} & ({ children: ReactNode; element?: never } | { element: HTMLElement; children?: never })

export const SurfaceContentContext = createContext<{
  handle: SurfaceHandle
  canEnter: boolean
  lazy: boolean
  reportSupport(part: SurfacePartId, reason: string | null | undefined): void
  reportNear(): void
} | null>(null)

export function usePartSupport(
  reportSupport: (part: SurfacePartId, reason: string | null | undefined) => void,
  partId: SurfacePartId,
  live: boolean | undefined,
  liveFallback: SurfaceLiveFallback | undefined,
  reason: string | null,
): boolean {
  const liveBlocked = Boolean(live) && liveFallback === 'page' && !captureEngine().honorsSurfaceLive
  const effectiveReason = liveBlocked ? LIVE_FALLBACK_PAGE_REASON : reason
  useLayoutEffect(() => {
    reportSupport(partId, effectiveReason)
    return () => reportSupport(partId, undefined)
  }, [reportSupport, partId, effectiveReason])
  return Boolean(effectiveReason)
}

export function useDeclarePagePresentation(active: boolean | undefined, store: ReturnType<typeof surfaceStoreOf>): void {
  useLayoutEffect(() => {
    if (active) return store.declarePresentation('page')
  }, [store, active])
}

export function useSurfaceHtmlContext() {
  const root = use(SurfaceContentContext)
  const renderingRoot = use(SurfaceRootContext)
  if (!root) throw new Error('Surface.HTML needs a Surface.Root.')
  if (renderingRoot?.wiring === 'canvas') {
    throw new Error('Surface.HTML belongs in the page tree. Use SceneSurface.HTML for scene-only content.')
  }
  return { root, controllerActive: renderingRoot?.controllerActive }
}
