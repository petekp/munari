// Surface prewarm for `/gpu` — names the cards later Surfaces will show, so
// the canvas builds their render pipelines while the page loads.
//
// The law: it asks the renderer for what a mounting Surface would ask for,
// under the same keys, so that Surface finds its pipelines and builds none. It
// draws nothing, never holds a frame, and a page without it downloads nothing
// more. The list is read when the build starts, as the children of the
// Three.js `Surface.Prewarm` are, and again only for a new renderer after a
// device loss.
//
// The fault: a `/gpu` Surface at rest on the page asks for no pipeline until
// its first lift. While a canvas draws, Safari stops the page's frames for each
// new pipeline, even one asked for asynchronously. The first press in
// Refraction stopped it for 361 ms at the longest and 1,102 ms in all. Built
// before any canvas drew, the same pipelines stopped no frame (M5, medians of 5
// loads, 2026-12-29, decisions.md #155).
//
// Ownership: this component decides when a build starts and says when it is
// done; `surfacePrewarmBuild.ts`, loaded with the first list, builds it.

import { useEffect, useRef } from 'react'
import { keepLoading, lazyModule } from '@munari/core'
import { useLatest } from '../primitives/useLatest'
import { useSurfaceGpuHost } from './host'
import type { ManifestUniformSpec, MaterialManifest } from './manifest'
import type { SurfaceProps } from './surfaceDom'

/** A Material Manifest whatever values its shader takes, since a list holds many. */
export type AnyMaterialManifest = Omit<MaterialManifest<never>, 'customUniforms'> & {
  readonly customUniforms: (Omit<ManifestUniformSpec<never>, 'initial'> & { readonly initial: unknown }) | null
}

/** A card a later Surface will show: the props that Surface gets, and how it moves. */
export interface PrewarmedSurface extends Pick<SurfaceProps, 'finish' | 'materialFactory' | 'shadow' | 'edgeLight'> {
  readonly material?: AnyMaterialManifest
  /**
   * How its scene places the card.
   * - `'moves'` (default): it has an `onFrame`. Builds the smooth edges of a
   *   turned card too.
   * - `'bends'`: its `onFrame` calls `deform`. Builds the shadow of a bent card
   *   too, when it has a `shadow`.
   * - `'none'`: it has no `onFrame`.
   */
  readonly motion?: 'none' | 'moves' | 'bends'
}

export interface SurfacePrewarmProps {
  /** The canvas that will show the Surfaces, when this is not inside it. */
  readonly canvasId?: string
  /** One entry for each kind of card. Read once, when the build starts; `{}` is a card with its page look. */
  readonly surfaces: readonly PrewarmedSurface[]
  /**
   * Called once, when every pipeline is built or has failed to build. It is
   * never called on a page that cannot draw with WebGPU, so do not hold the
   * page for it.
   */
  readonly onReady?: () => void
}

const buildCode = lazyModule(() => import('./surfacePrewarmBuild'), 'the code that builds Surfaces ahead could not load, so each builds at its first lift.')

export function SurfacePrewarm({ canvasId = '', surfaces, onReady }: SurfacePrewarmProps) {
  const host = useSurfaceGpuHost(canvasId)
  const surfacesRef = useLatest(surfaces)
  const onReadyRef = useLatest(onReady)
  const saidReady = useRef(false)

  useEffect(() => {
    let stop = () => {}
    const start = () => {
      stop()
      const { renderer } = host
      if (!renderer) return
      const build = new AbortController()
      const stopLoading = keepLoading(buildCode, ({ prewarmSurfaces }) => {
        void prewarmSurfaces({ renderer, lighting: host.lighting, surfaces: surfacesRef.current, signal: build.signal }).then(() => {
          if (build.signal.aborted || host.renderer !== renderer || saidReady.current) return
          saidReady.current = true
          onReadyRef.current?.()
        })
      })
      stop = () => {
        stopLoading()
        build.abort()
      }
    }
    const stopListening = host.onReady(start)
    start()
    return () => {
      stopListening()
      stop()
    }
  }, [host, surfacesRef, onReadyRef])

  return null
}
