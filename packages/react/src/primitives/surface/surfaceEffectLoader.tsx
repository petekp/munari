// Surface effect loader — mounts the effects a Surface.Mesh's Surface lists,
// whose code each loads the first time a canvas needs it.
//
// The law: an effect belongs to the Surface and not to what the mesh wears, so
// it mounts beside the material slot and works with none. The presenter's
// first draw waits for the code, for a limited time (surfaceMeshMaterial.ts),
// so a card seldom lifts dark and lights up later. A load that fails draws the
// card without that effect.
//
// Three draws two transparent meshes of one order and depth by `id`, which it
// gives in the order they are made. Until 2026-12-30 each effect made its own
// mesh as its code arrived, so two that draw over the card lay in the order of
// their downloads. A card makes its front meshes in the order of its list.
//
// Ownership: SurfaceMesh.tsx mounts this in its mesh. FinishRigProvider
// (finishLoader.tsx) gives the canvas's key light, null where nothing is lit.
// Each effect's draws are its own module's, handed the hooks and values that
// live in the canvas's own chunk.

import { createContext, use, useCallback, useLayoutEffect, useState } from 'react'
import * as THREE from 'three'
import { useThree } from '@react-three/fiber'

import { useLazyModule } from '../../lib/useLazyModule'
import { drawBeforePaint } from '../canvasFrame'
import { releaseWhenUndrawn, useSurfaceCompiled } from './surfaceCompiled'
import { useSurfaceTextureFor } from './surfaceContext'
import type { EffectSources, SurfaceEffect } from './surfaceEffect'
import type { SurfaceFinish } from './surfaceFinish'
import { SurfaceFrameContext } from './surfaceFrame'
import { useSurfaceHostContext } from './surfaceHostContext'
import type { KeyLight, SurfaceLight } from './surfaceLight'
import type { SurfaceStore } from './surfaceHandleTypes'
import type { SurfaceMeshProps } from './surfaceMeshProps'

export const CanvasKeyLightContext = createContext<SurfaceLight | KeyLight | null>(null)

interface DeferredEffectProps extends Pick<EffectSources, 'place' | 'slot' | 'body' | 'custom' | 'flat' | 'drawsColor' | 'holdDraw' | 'frontMesh' | 'holdLanding' | 'landing'> {
  readonly effect: SurfaceEffect
}

interface MeshEffectsProps extends Pick<EffectSources, 'slot' | 'holdDraw' | 'drawsColor' | 'landing'> {
  readonly store: SurfaceStore
  readonly effects: readonly SurfaceEffect[]
  /** What the mesh wears: its own `material` and `geometry`, or the Surface's `finish`. */
  readonly worn: Pick<SurfaceMeshProps, 'material' | 'geometry'>
  readonly finish: SurfaceFinish | null
}

function createFrontMeshes(): EffectSources['frontMesh'] {
  const made: THREE.Mesh[] = []
  return (place) => {
    while (made.length < place) made.push(new THREE.Mesh())
    return (made[place] ??= new THREE.Mesh())
  }
}

/** The effects of the Surface.Mesh this mounts in. */
export function MeshEffects({ effects, worn, finish, store, ...mesh }: MeshEffectsProps) {
  const [frontMesh] = useState(createFrontMeshes)
  const custom = worn.material !== undefined
  return effects.map((effect, place) => (
    <DeferredEffect key={effect.kind.id} {...mesh} effect={effect} place={place} frontMesh={frontMesh} holdLanding={store.holdLanding} custom={custom} body={custom ? null : (finish?.color ?? null)} flat={worn.geometry === undefined} />
  ))
}

function DeferredEffect({ effect: { kind, options }, ...props }: DeferredEffectProps) {
  const canvasKey = use(CanvasKeyLightContext)
  const frames = use(SurfaceFrameContext)
  const canDraw = canvasKey !== null || !kind.needsKeyLight
  const code = useLazyModule(kind.load, canDraw)
  const capture = useSurfaceTextureFor('effects')
  const invalidate = useThree((state) => state.invalidate)
  const get = useThree((state) => state.get)
  const redraw = useCallback(() => drawBeforePaint(get), [get])
  const host = useSurfaceHostContext()
  const loading = canDraw && code === null
  const { holdDraw } = props
  useLayoutEffect(() => (loading ? holdDraw() : undefined), [loading, holdDraw])
  if (!canDraw || !frames || code === null || code === 'unavailable') return null
  return code.renderEffect({ ...props, canvasKey, capture, frames, invalidate, redraw, host, release: releaseWhenUndrawn, useCompiled: useSurfaceCompiled }, options)
}
