// Surfaces built ahead for `/gpu` — the canvas builds the render pipelines of
// each card at rest on the page, and of the cards `Surface.Prewarm` names,
// while the page is idle.
//
// The law: a mounted Surface that is not in the scene asks for what its lift
// will draw with, so no app writes a line for it. `Surface.Prewarm` is for a
// card that is not on the page yet. Both ask the renderer under the keys a
// lifting Surface uses, so that Surface finds its pipelines and builds none.
// Nothing here draws or holds a frame. A Surface that is in the scene as it
// mounts asks through its own draws, so a page with only those does not
// download the build code. Neither does a page without WebGPU or a capture
// engine, where only a lone image or video can lift. Cards ask
// again only when their look changes, or for a new renderer after a device loss.
//
// The fault: a `/gpu` Surface at rest on the page asked for no pipeline until
// its first lift. While a canvas draws, Safari stops the page's frames for each
// new pipeline, even one asked for asynchronously. The first press in
// Refraction stopped it for 361 ms at the longest and 1,102 ms in all. Built
// before any canvas drew, the same pipelines stopped no frame (M5, medians of 5
// loads, 2026-12-29, decisions.md #155).
//
// Ownership: this module says which cards wait and when they stop waiting;
// `surfacePrewarmBuild.ts`, loaded with the first one, builds them.

import { useEffect, useRef } from 'react'
import { captureAvailable, keepLoading, lazyModule } from '@munari/core'
import { useLatest } from '../primitives/useLatest'
import { useSurfaceGpuHost, type GpuHost } from './host'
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
  /** One entry for each kind of card that mounts later. Read once, when the build starts; `{}` is a card with its page look. */
  readonly surfaces: readonly PrewarmedSurface[]
  /**
   * Called once, when the canvas has no pipeline left to build ahead. It is
   * never called on a page that cannot draw with WebGPU or on a canvas that
   * never stops drawing, so do not hold the page for it.
   */
  readonly onReady?: () => void
}

/** A card to build, with what only a mounted one can say. */
export interface CardAhead extends PrewarmedSurface {
  /** The element whose CSS shadow and outline its pad draws. A card without one gets the pad. */
  readonly chromeEl?: HTMLElement
  /** Whether its plane has `segments` for `deform` to bend. */
  readonly hasSegments?: boolean
}

const buildCode = lazyModule(() => import('./surfacePrewarmBuild'), 'the code that builds Surfaces ahead could not load, so each builds at its first lift.')

/** Keeps `cards` waiting for their builds on each renderer the host gets, until the returned function runs. */
function keepBuildingAhead(host: GpuHost, cards: () => readonly CardAhead[], onBuilt?: () => void): () => void {
  let stop = () => {}
  const start = () => {
    stop()
    if (!host.renderer) return
    let leaveQueue = () => {}
    const stopLoading = keepLoading(buildCode, ({ buildAhead }) => { leaveQueue = buildAhead(host, cards(), onBuilt) })
    stop = () => {
      stopLoading()
      leaveQueue()
    }
  }
  const stopListening = host.onReady(start)
  start()
  return () => {
    stopListening()
    stop()
  }
}

interface MountedSurface extends Pick<PrewarmedSurface, 'finish' | 'materialFactory' | 'shadow' | 'edgeLight'> {
  readonly material: object | undefined
  readonly onFrame: unknown
  readonly segments: readonly [number | readonly number[], number | readonly number[]]
  readonly inScene: boolean
  readonly drawInScene: boolean
  /** In the scene, but too far from the window to draw. */
  readonly isFar: boolean
  readonly chromeEl: HTMLElement | null
}

/** Builds a mounted Surface's pipelines while it rests out of the scene. One in the scene asks through its own draws. */
export function useBuiltAtRest(host: GpuHost, surface: MountedSurface): void {
  const surfaceRef = useLatest(surface)
  const { finish, material, materialFactory, shadow, edgeLight, segments, inScene, drawInScene, isFar, chromeEl } = surface
  const rests = drawInScene && (!inScene || isFar)
  const motion = surface.onFrame ? 'moves' : 'none'
  const hasSegments = segments.some((axis) => axis !== 1)
  // By value, since an inline `finish` or `shadow` is a new object in each render.
  const look = rests ? JSON.stringify([finish, shadow, Boolean(edgeLight), motion, hasSegments]) : ''
  useEffect(() => {
    if (!rests || !chromeEl || !captureAvailable()) return
    return keepBuildingAhead(host, () => {
      const { finish, material, materialFactory, shadow, edgeLight } = surfaceRef.current
      // SAFETY: `Surface` types its `material` as a manifest, and the build reads nothing that depends on its uniform values.
      return [{ finish, material: material as AnyMaterialManifest | undefined, materialFactory, shadow, edgeLight, motion, hasSegments, chromeEl }]
    })
  }, [host, rests, look, material, materialFactory, motion, hasSegments, chromeEl, surfaceRef])
}

/** Builds the pipelines of cards that are not on the page yet. A mounted Surface needs no entry. */
export function SurfacePrewarm({ canvasId = '', surfaces, onReady }: SurfacePrewarmProps) {
  const host = useSurfaceGpuHost(canvasId)
  const surfacesRef = useLatest(surfaces)
  const onReadyRef = useLatest(onReady)
  const saidReady = useRef(false)

  useEffect(() => keepBuildingAhead(host, () => surfacesRef.current, () => {
    if (saidReady.current) return
    saidReady.current = true
    onReadyRef.current?.()
  }), [host, surfacesRef, onReadyRef])

  return null
}
