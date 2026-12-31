// Surface effect — what a three.js Surface draws beside its card, as one list.
//
// The law: the kind of an effect carries the loader of its own draw code, so a
// page downloads the code of the effects it lists and of no other. That code is
// a component mounted in the mesh, so each effect keeps its own materials,
// fade and holds.
//
// Ownership: this module holds the types, which every page with a Surface
// loads. `lib/effectList.ts` owns the rules of the list, surfaceEffectLoader.tsx
// mounts a mesh's effects, and each effect's own module draws it. The twin on
// /gpu is gpu/surfaceEffect.ts.

import type { ReactNode } from 'react'
import type * as THREE from 'three'
import type { LazyModule } from '@munari/core'
import { resolveEffects, type EffectList } from '../../lib/effectList'
import type { PageCutSources } from './edgeLightPageCuts'
import type { useSurfaceCompiled } from './surfaceCompiled'
import type { SurfaceMaterialValue } from './surfaceContext'
import type { createSurfaceFrameChannel } from './surfaceFrame'
import type { KeyLight, SurfaceLight } from './surfaceLight'

/** An effect a Surface draws, from `edgeLight()` or a factory of `defineSurfaceEffect`. */
export interface SurfaceEffect {
  readonly kind: EffectKind<unknown>
  readonly options: unknown
}

/** A Surface's effects. An entry that is `false`, `null` or `undefined` draws nothing, so `isLit && edgeLight()` works. */
export type SurfaceEffectList = EffectList<SurfaceEffect>

export interface EffectKind<TOptions> {
  readonly binding: 'three'
  /** Tells its mounted component from every other kind's. */
  readonly id: string
  /** It lights nothing on a canvas with `lighting="none"`, so there its code never loads. */
  readonly needsKeyLight: boolean
  readonly load: LazyModule<EffectCode<TOptions>>
}

export interface EffectCode<TOptions> {
  renderEffect(sources: EffectSources, options: TOptions): ReactNode
}

/** What an effect gets from the mesh and the canvas it draws in. */
export interface EffectSources extends PageCutSources {
  /** The canvas's key light; null where nothing is lit. */
  readonly canvasKey: SurfaceLight | KeyLight | null
  /** The effect's index in the list, which orders the draws of one stage. */
  readonly place: number
  readonly slot: Pick<SurfaceMaterialValue, 'radii' | 'size'>
  /** Keeps the content's first draw for the effect, for a limited time. The return ends the hold. */
  readonly holdDraw: () => () => void
  /** The mesh to draw over the content with. Three draws a card's from the first effect of the list to the last. */
  readonly frontMesh: (place: number) => THREE.Mesh
  readonly capture: THREE.Texture
  /** The color the content's material draws where the capture is clear, sRGB hex; null when the capture draws all of it. */
  readonly body: string | null
  /** The content draws a material of the developer's, which can move its vertices. */
  readonly custom: boolean
  /** The content is the flat plane `Surface.Mesh` builds. */
  readonly flat: boolean
  /** Whether the content's draw in the canvas draw now running writes color. */
  readonly drawsColor: () => boolean
  readonly holdLanding: (busy: () => boolean) => () => void
  /** Asks the canvas for a frame. */
  readonly invalidate: () => void
  readonly frames: ReturnType<typeof createSurfaceFrameChannel>
  readonly useCompiled: typeof useSurfaceCompiled
}

/** The effects a card with this list draws. */
export function listedEffects(list: SurfaceEffectList | undefined): readonly SurfaceEffect[] {
  return resolveEffects(list, 'three', '@petepetrash/munari')
}
