// Surface HTML context & support helpers — extracted from `Surface.tsx` to keep
// per-module token size bounded while sharing the HTML part props and live
// fallback gate between `Surface` and `SceneSurface`.

import { createContext, use, useCallback, useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { captureEngine, type SurfaceChrome, type SurfacePartId } from '@munari/core'
import type { PageTarget } from '../pageTarget'
import type { CustomProperties } from './surfaceBody'
import { SurfaceRootContext } from './surfaceContext'
import type { surfaceStoreOf, SurfaceHandle } from './surfaceHandle'
import type { SurfaceResolution, SurfaceSize } from './surfaceSourceRuntime'
import type { SurfaceLiveFallback } from './surfaceSupport'
import type { SurfaceRefusalCode } from './surfaceStatus'

export type SurfaceHTMLProps = {
  children: ReactNode
  part?: SurfacePartId
  resolution?: SurfaceResolution
  /**
   * Follow unsolicited DOM/CSS changes — an animation, clock, video, or external
   * prop update after mount. Without `live`, both engines follow user input,
   * layout, fonts, images, transition ends, and `useSurfaceRefresh()`, and
   * freeze CSS/Web Animations while in the scene (see `onFreezeChange`). With
   * `live`, HTML-in-canvas accepts every compositor paint once the canvas has
   * first presented the content, and freezes it until then (decisions.md #67).
   * snapDOM ignores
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
  /** Class of the Surface element, the one element this part adds to its parent (decisions.md #128). */
  pageClassName?: string
  /** Use a span for content in a paragraph. The source remains one unbroken box. */
  as?: 'div' | 'span'
  /** Reflow removes the page slot only after a proven canvas draw. */
  layout?: 'preserve' | 'reflow'
  /** Style of the Surface element; `hidden` takes it out of the parent's layout. */
  pageStyle?: Omit<CSSProperties, 'visibility' | 'pointerEvents' | 'display' | 'willChange' | 'translate'> & CustomProperties
} & ({ hidden?: false; size?: SurfaceSize } | { hidden: boolean; size: SurfaceSize })

export type SceneSurfaceHTMLProps = {
  part?: SurfacePartId
  size: SurfaceSize
  resolution?: SurfaceResolution
  /** See `SurfaceHTMLProps.live`. */
  live?: boolean
} & ({ children: ReactNode; element?: never } | { element: HTMLElement; children?: never })

/**
 * What a part tells its Surface: why it refuses capture, 'preparing' while the
 * page must keep showing it, or null. `reason` in the status stays null for
 * 'preparing', so the Surface reads as waiting.
 */
type PartReport = SurfaceRefusalCode | 'preparing' | null

export const SurfaceContentContext = createContext<{
  handle: SurfaceHandle
  canEnter: boolean
  lazy: boolean
  reportSupport(part: SurfacePartId, report: PartReport | undefined): void
  reportNear(): void
} | null>(null)

/**
 * The Surface's content refusal, and the reporter each part calls; `undefined`
 * withdraws a part. A part held on the page for `liveFallback` outranks another
 * part's content refusal, as on /gpu, whatever order the parts registered in.
 * Last, whether a part is still preparing.
 */
export function usePartRefusals(): readonly [SurfaceRefusalCode | null, (part: SurfacePartId, report: PartReport | undefined) => void, boolean] {
  const [reports, setReports] = useState<ReadonlyMap<SurfacePartId, PartReport>>(() => new Map())
  const reportSupport = useCallback((part: SurfacePartId, report: PartReport | undefined) => {
    setReports(current => {
      if (current.get(part) === report && (report !== undefined || !current.has(part))) return current
      const next = new Map(current)
      if (report === undefined) next.delete(part)
      else next.set(part, report)
      return next
    })
  }, [])
  const reported = [...reports.values()]
  const refusals = reported.filter(value => value !== 'preparing')
  return [refusals.find(value => value === 'live-fallback') ?? refusals.find(value => value !== null) ?? null, reportSupport, reported.includes('preparing')]
}

export function usePartSupport(
  reportSupport: (part: SurfacePartId, report: PartReport | undefined) => void,
  partId: SurfacePartId,
  live: boolean | undefined,
  liveFallback: SurfaceLiveFallback | undefined,
  reason: SurfaceRefusalCode | null,
  preparing: boolean,
): boolean {
  const liveBlocked = Boolean(live) && liveFallback === 'page' && !captureEngine().honorsSurfaceLive
  const effectiveReason = liveBlocked ? 'live-fallback' : reason
  const report = effectiveReason ?? (preparing ? 'preparing' : null)
  useLayoutEffect(() => {
    reportSupport(partId, report)
    return () => reportSupport(partId, undefined)
  }, [reportSupport, partId, report])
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
