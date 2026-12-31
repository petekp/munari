// Surface effect — what a `/gpu` Surface draws beside its card, as one list.
//
// The law: the kind of an effect carries the loader of its own draw code, so a
// page downloads the code of the effects it lists and of no other.
//
// Ownership: this module holds the types and starts the loads, which every page
// with a Surface runs. `lib/effectList.ts` owns the rules of the
// list, `surfaceEffects.ts` runs a card's effects inside the engine, and each
// effect's own module draws it.

import { useEffect } from 'react'
import { keepLoading, type LazyModule } from '@munari/core'
import { resolveEffects, useHeldEffectList, type EffectList } from '../lib/effectList'
import type { GpuDrawItem } from './gpuDrawTypes'
import type { SurfacePose } from './surfaceDom'
import type { SurfaceMaterialPresentation } from './surfaceMaterialSlot'
import type { SurfaceTick } from './surfaceTick'
import type { GpuGeometry, GpuMaterial, GpuRenderer, GpuSurfaceTexture } from './webgpu'

/** An effect a Surface draws, from `pageShadow()`, `edgeLight()` or a factory of `defineSurfaceEffect`. */
export interface SurfaceEffect {
  readonly kind: EffectKind<unknown>
  readonly options: unknown
}

/** A Surface's effects. An entry that is `false`, `null` or `undefined` draws nothing, so `isLit && edgeLight()` works. */
export type SurfaceEffectList = EffectList<SurfaceEffect>

export interface EffectKind<TOptions> {
  readonly binding: 'gpu'
  readonly name: string
  /** It lights nothing on a canvas with `lighting="none"`, so there its code never loads. */
  readonly needsKeyLight: boolean
  readonly load: LazyModule<EffectCode<TOptions>>
  /** Set by the one kind that fades the content's own CSS shadow (decisions.md #103). */
  readonly cssShadow?: CssShadowCapture<TOptions>
}

export interface CssShadowCapture<TOptions> {
  fades(options: TOptions): boolean
  readonly load: LazyModule<typeof import('./surfaceShadowApart')>
}

export interface EffectCode<TOptions> {
  createEffect(environment: EffectEnvironment, options: TOptions): EffectRuntime<TOptions>
}

export interface EffectEnvironment {
  readonly renderer: GpuRenderer
  /** Runs when a build of the effect settles, either way. */
  changed(): void
  /** Draws the canvas before the browser next paints. */
  redraw(): void
}

export interface EffectFrame<T> {
  readonly tick: SurfaceTick<T>
  readonly card: GpuDrawItem
  /** The card's material. `card.material` stands in for it while the card's own CSS shadow fades. */
  readonly material: GpuMaterial
  readonly tex: GpuSurfaceTexture
  readonly shown: SurfaceMaterialPresentation['shown']
  readonly pose: SurfacePose
  /** The card draws the shadow and outline its capture holds, so no effect draws them. */
  readonly padDrawn: boolean
}

export interface EffectDraws {
  /** Drawn under every card of the render order. */
  readonly behind?: readonly GpuDrawItem[]
  /** Drawn over the card. */
  readonly front?: readonly GpuDrawItem[]
}

/** One effect of one Surface. */
export interface EffectRuntime<TOptions> {
  /** How far it draws past the card's box with its options as they are, CSS px. */
  readonly reach: number
  readonly readsKeyLight: boolean
  update(options: TOptions): void
  /** Runs when the card gets another material or plane. */
  follow?(material: GpuMaterial | null, geometry: GpuGeometry | null): void
  /** Says whether the scene shows the card before it. One that comes late fades in, and one that was there draws at full strength at once. */
  setLate?(isLate: boolean): void
  /** Whether nothing it draws beside `material` is still building. */
  isSettled(material: GpuMaterial): boolean
  /** Asks for every pipeline it needs beside `material` on `geometry`, and says whether none is still building. */
  prewarm(material: GpuMaterial, geometry: GpuGeometry): boolean
  draws<T>(frame: EffectFrame<T>): EffectDraws | null
  /** Whether its next frame differs with nothing else moving. */
  isMoving?(): boolean
  /** Whether a landing has to wait at `now` for it to fade out. */
  holdsLanding?(now: number): boolean
  /** The weight of the content's own CSS shadow at `altitude`, CSS px. */
  cssShadowWeight?(altitude: number): number
  dispose(): void
}

const NOTHING: SurfaceEffectList = []

/** The effects a card with this list draws. */
export function listedEffects(list: SurfaceEffectList | undefined): readonly SurfaceEffect[] {
  return resolveEffects(list, 'gpu', '@petepetrash/munari/gpu')
}

/**
 * The Surface's effects, kept while their values hold. Their code starts to load
 * as the Surface mounts, beside the engine's. The code of an effect that needs
 * the key light waits for the canvas, which can have none.
 */
export function useHeldEffects(list: SurfaceEffectList | undefined, drawInScene: boolean): readonly SurfaceEffect[] {
  const effects = useHeldEffectList(listedEffects(drawInScene ? list : NOTHING))
  useEffect(() => {
    const stops = effects.filter(({ kind }) => !kind.needsKeyLight).map(({ kind }) => keepLoading(kind.load))
    return () => { for (const stop of stops) stop() }
  }, [effects])
  return effects
}
