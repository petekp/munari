// Direct media runtime slot — owns the lazy handle to `surfaceDirectMedia.ts`
// so `surfaceRuntime.ts` stays small and never imports detection, style rules,
// or 2D capture code eagerly.
//
// Ownership: `@petepetrash/munari/gpu`; instantiated once per Surface runtime.

import { keepLoading, type DomTextureSource } from '@munari/core'
import type { GpuHost, HostInternal } from './host'
import type { DirectMediaLoader } from './surfaceDirectMedia'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'

export interface DirectMediaSlot {
  start<T>(
    surface: SurfaceRuntime<T>,
    host: GpuHost,
    captureRoot: HTMLDivElement,
    internal: HostInternal | undefined,
    attach: (source: DomTextureSource) => void,
  ): boolean
  resolveRefusal<T>(
    surface: SurfaceRuntime<T>,
    engine: HostInternal['engine'] | undefined,
  ): { readonly usesDirect: boolean; readonly refusal: SurfaceRuntime<T>['refusal']; readonly directMediaRefused: boolean }
  stop(): void
}

export function createDirectMediaSlot(): DirectMediaSlot {
  let loader: DirectMediaLoader | null = null
  let stopLoad: (() => void) | null = null
  let stopReport: (() => void) | null = null

  const getLoader = (engine: HostInternal['engine'] | undefined): DirectMediaLoader | null => {
    if (loader || !engine) return loader
    const mod = engine.directMediaCode.state()
    if (mod && mod !== 'unavailable') loader = mod.createDirectMediaLoader()
    return loader
  }

  const cancelLoad = () => {
    stopLoad?.()
    stopLoad = null
    stopReport?.()
    stopReport = null
  }

  return {
    start(surface, host, captureRoot, internal, attach) {
      const { props } = surface.inputs
      const engine = internal?.engine
      if (surface.copy || !props.exclusive || !props.liveRoot || !engine?.directMediaCandidate(props.liveRoot)) return false
      const active = getLoader(engine)
      if (active) {
        active.start(surface, host, captureRoot, internal, attach)
        return Boolean(surface.hold.directMedia)
      }
      return engine.directMediaCode.state() === null
    },
    resolveRefusal(surface, engine) {
      const active = getLoader(engine)
      if (active) {
        cancelLoad()
        return active.resolveRefusal(surface, engine)
      }
      const { activeInScene, props } = surface.inputs
      if (!surface.copy && props.exclusive && activeInScene && engine?.directMediaCandidate(props.liveRoot)) {
        const notify = () => { if (surface.mounted) surface.requestPresentation() }
        // Keep subscribing and retrying while unloaded (including after a failure)
        // so both the first caller and late mountees republish on settle and retry.
        stopReport ??= engine.directMediaCode.subscribe(notify)
        stopLoad ??= keepLoading(engine.directMediaCode, () => {
          cancelLoad()
          notify()
        })
        if (engine.directMediaCode.state() === null) {
          surface.hold.directMediaPending = true
          return { usesDirect: true, refusal: 'preparing', directMediaRefused: false }
        }
        surface.hold.directMediaPending = false
        return { usesDirect: false, refusal: 'capture-unavailable', directMediaRefused: false }
      }
      cancelLoad()
      surface.hold.directMediaPending = false
      return {
        usesDirect: false,
        refusal: surface.copy ? surface.copy.refusal : activeInScene && engine
          ? engine.exclusiveContentRefusal(props.liveRoot, surface.hold, surface.pageHeld, props)
          : props.exclusive ? 'preparing' : null,
        directMediaRefused: false,
      }
    },
    stop() {
      cancelLoad()
    },
  }
}
