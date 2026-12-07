// Surface slot material — what a Surface.Mesh's material slot holds when the
// default material does not draw: the caller's material or the Surface's
// finish, and the pad mesh beside it.
//
// The law: a custom or finish material samples the box, uv 0..1, and draws
// nothing of the capture's pad. Where the presenter draws the pad
// (decisions.md #97), the pad mesh draws it as a second mesh. Its code loads
// with import() the first time a presenter needs it, so a page whose
// Surfaces carry no outer ink, or wear only the default material, downloads
// none of it. Until it loads it holds the presenter's first draw, as a
// finish holds for its code (finishLoader.tsx). It is read from a store,
// not through React.lazy: a Suspense boundary reveals its content at least
// 300 ms after its fallback, which held the first frame of a custom
// material with outer ink 330 ms longer (instruments/pad-mesh, 2026-12-07).
//
// Ownership: SurfaceMesh renders the slot inside its mesh and decides
// whether the pad is drawn; the pad mesh is surfacePadMesh.tsx.

import { useEffect, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react'
import * as THREE from 'three'
import type { SurfaceMeshProps } from './SurfaceMesh'
import { SurfaceMaterialContext, type SurfaceMaterialValue } from './surfaceContext'
import { DeferredFinishMaterial } from './finishLoader'
import type { SurfaceFinish } from './surfaceFinish'

type PadMeshCode = typeof import('./surfacePadMesh')

let padMeshCode: PadMeshCode | null = null
let request: Promise<void> | null = null
const listeners = new Set<() => void>()

function loadPadMeshCode(): void {
  request ??= import('./surfacePadMesh').then(
    (code) => {
      padMeshCode = code
      for (const listener of [...listeners]) listener()
    },
    (error) => {
      // The next presenter to mount asks again.
      request = null
      console.error('[munari] the pad mesh code could not load, so a custom or finish material draws its box without the outer ink.', error)
    },
  )
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function PadMesh({ hold }: { readonly hold: SurfaceMaterialValue['hold'] }) {
  const code = useSyncExternalStore(subscribe, () => padMeshCode, () => null)
  useEffect(loadPadMeshCode, [])
  return code ? <code.SurfacePadMesh /> : <HoldCompile hold={hold} />
}

function HoldCompile({ hold }: { readonly hold: SurfaceMaterialValue['hold'] }) {
  useLayoutEffect(() => hold(), [hold])
  return null
}

/** A Surface with a finish wears it wherever the mesh brings no material. */
export function slotMaterialOf(material: SurfaceMeshProps['material'], finish: SurfaceFinish | null): SurfaceMeshProps['material'] {
  if (material !== undefined || !finish) return material
  return <DeferredFinishMaterial />
}

interface SlotMaterialProps {
  readonly material: NonNullable<SurfaceMeshProps['material']>
  readonly slot: SurfaceMaterialValue
  /** The presenter draws the capture's pad. */
  readonly pad: boolean
}

export function SlotMaterial({ material, slot, pad }: SlotMaterialProps): ReactNode {
  return (
    <SurfaceMaterialContext value={slot}>
      {material instanceof THREE.Material ? <primitive object={material} attach="material" /> : material}
      {pad ? <PadMesh hold={slot.hold} /> : null}
    </SurfaceMaterialContext>
  )
}
