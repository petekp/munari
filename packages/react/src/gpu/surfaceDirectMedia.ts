// Lazy direct media bundle — keeps `directMediaDetect.ts`,
// `directMediaStyle.ts`, `directMediaWatch.ts`, `directMediaSource.ts`, and
// the loader behind a single `import('./surfaceDirectMedia')` split in
// `surfaceContent.ts` so pages without eligible media download none of it.
//
// Ownership: `@petepetrash/munari/gpu`; loaded via `directMediaCode`.

import { crossingAtRest, type DomTextureSource } from '@munari/core'
import { canUseDirectMediaKind, inspectDirectMedia } from './directMediaDetect'
import { createDirectMediaSource, type DirectMediaSource } from './directMediaSource'
import type { GpuHost, HostInternal } from './host'
import { slotCaptureScale } from './surfaceCaptureScale'
import type { SurfaceHoldState } from './surfaceResources'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'
import type { SurfaceStatusCode } from '../primitives/surface/surfaceStatus'

export interface DirectMediaLoader {
  start<T>(
    surface: SurfaceRuntime<T>,
    host: GpuHost,
    captureRoot: HTMLDivElement,
    internal: HostInternal | undefined,
    attach: (source: DomTextureSource) => void,
  ): void
  resolveRefusal<T>(
    surface: SurfaceRuntime<T>,
    engine: HostInternal['engine'] | undefined,
  ): { readonly usesDirect: boolean; readonly refusal: SurfaceRuntime<T>['refusal']; readonly directMediaRefused: boolean }
}

export function directMediaContentRefusal(root: HTMLElement, state: SurfaceHoldState): SurfaceStatusCode | null | undefined {
  const inspected = inspectDirectMedia(root)
  const eligible = inspected.eligible && canUseDirectMediaKind(root, inspected.kind)
  if (state.directMedia) {
    if (eligible && inspected.element === state.directMedia.media) return state.directMedia.refusal()
    return eligible ? null : (!inspected.eligible ? inspected.refusal ?? undefined : undefined)
  }
  return eligible ? null : undefined
}

function directStillValid<T>(surface: SurfaceRuntime<T>, media: Element): boolean {
  const { activeInScene, props } = surface.inputs
  if (surface.copy || !props.exclusive || !activeInScene || !props.liveRoot) return false
  const inspected = inspectDirectMedia(props.liveRoot)
  return inspected.eligible && inspected.element === media && canUseDirectMediaKind(props.liveRoot, inspected.kind)
}

function resetToPageAndTeardown<T>(surface: SurfaceRuntime<T>): void {
  surface.crossing = crossingAtRest()
  surface.enterPage()
  surface.syncDomHold()
  surface.teardown()
}

export function createDirectMediaLoader(): DirectMediaLoader {
  return {
    resolveRefusal(surface, engine) {
      const dm = surface.hold.directMedia
      if (dm && !directStillValid(surface, dm.media)) resetToPageAndTeardown(surface)
      const { activeInScene, props } = surface.inputs
      const usesDirect = !surface.copy && props.exclusive && activeInScene && Boolean(props.liveRoot) && (() => {
        if (!props.liveRoot) return false
        const inspected = inspectDirectMedia(props.liveRoot)
        return inspected.eligible && canUseDirectMediaKind(props.liveRoot, inspected.kind)
      })()
      // Returning to direct media from a DOM capture source (e.g. caption removed under snapDOM)
      // must return the live node to the page and dispose the old source first.
      if (usesDirect && !surface.hold.directMedia && surface.source) resetToPageAndTeardown(surface)
      if (usesDirect && !surface.hold.directMedia) surface.hold.directMediaPending = true
      const refusal = surface.copy ? surface.copy.refusal : activeInScene && engine
        ? engine.exclusiveContentRefusal(props.liveRoot, surface.hold, surface.pageHeld, props)
        : props.exclusive ? 'preparing' : null
      const directMediaRefused = Boolean(surface.hold.directMedia && refusal !== null)
      if (!(activeInScene && refusal === null) && !usesDirect) {
        surface.hold.directMediaPending = false
      }
      return { usesDirect, refusal, directMediaRefused }
    },
    start(surface, _host, captureRoot, _internal, attach) {
      const { props } = surface.inputs
      if (surface.copy || !props.exclusive || !props.liveRoot) return
      const inspected = inspectDirectMedia(props.liveRoot)
      if (!inspected.eligible || !canUseDirectMediaKind(props.liveRoot, inspected.kind)) return
      const p0 = surface.props
      const [storeW, storeH] = p0.size
      let dmSource: DirectMediaSource | null = null
      const created = createDirectMediaSource(
        inspected.element,
        props.liveRoot,
        inspected.kind,
        storeW,
        storeH,
        {
          scale: slotCaptureScale(p0),
          live: p0.effectiveLive,
          captureRoot,
          onStatusChange: () => {
            if (!dmSource || !surface.mounted || surface.hold.directMedia !== dmSource) return
            surface.requestPresentation()
          },
          onContentChange: () => {
            if (!dmSource || !surface.mounted || surface.hold.directMedia !== dmSource) return
            if (!directStillValid(surface, dmSource.media)) {
              surface.requestPresentation()
            }
          },
        },
      )
      dmSource = created
      surface.hold.directMedia = dmSource
      surface.hold.directMediaPending = false
      attach(dmSource)
    },
  }
}
