// A Surface mesh's place in the pointer's hit order — its hit region, its
// occlusion mark and its entry among overlapping Surfaces.
//
// Ownership: SurfaceMesh supplies the state its hit region reads and owns the
// route controller. This hook installs both on the mounted mesh.

import { useLayoutEffect, useMemo } from 'react'
import type * as THREE from 'three'
import { useLatest } from '../useLatest'
import type { SurfacePointerEvents } from './surfaceMeshProps'
import { registerOutline } from './surfaceHitOutlines'
import { surfaceHitRegion, surfacePointerRegion, type SurfaceHitRegionState } from './surfaceHitRegion'
import type { SurfaceRouteController } from './surfaceNativeRoute'
import { markSurfaceMesh, type OcclusionCanvas } from './surfaceOcclusion'
import { registerOverlap } from './surfaceOverlap'

export interface SurfacePointerRegionInput {
  readonly hears: () => boolean
  readonly authoredRaycast: THREE.Object3D['raycast'] | undefined
  readonly pointerEvents: SurfacePointerEvents
  readonly runtime: { readonly element: HTMLElement | null; readonly source: { readonly host: HTMLElement } } | null
  readonly radii: SurfaceHitRegionState['radii']
  readonly width: number
  readonly height: number
  readonly canvas: HTMLCanvasElement
}

export function useSurfacePointerRegion(
  mesh: THREE.Mesh | null,
  route: SurfaceRouteController,
  get: () => OcclusionCanvas,
  input: SurfacePointerRegionInput,
): THREE.Object3D['raycast'] {
  const latest = useLatest(input)
  const state = useMemo<SurfaceHitRegionState>(() => ({
    hears: () => latest.current.hears(),
    riding: route.riding,
    authoredRaycast: () => latest.current.authoredRaycast,
    pointerEvents: () => latest.current.pointerEvents,
    element: () => latest.current.runtime?.element ?? null,
    radii: () => latest.current.radii(),
    size: () => [latest.current.width, latest.current.height],
    canvas: () => latest.current.canvas,
  }), [latest, route])
  useLayoutEffect(() => {
    if (!mesh) return
    const unmark = markSurfaceMesh(mesh, get)
    const unregisterOutline = registerOutline(mesh, state)
    const unregister = registerOverlap(mesh, {
      takesRay: surfacePointerRegion(state),
      host: () => latest.current.runtime?.source.host ?? null,
      root: state.element,
      riding: route.riding,
      relayPress: route.relayPress,
    })
    return () => {
      unregister()
      unregisterOutline()
      unmark()
    }
  }, [mesh, get, state, route, latest])
  // Installed unconditionally and never swapped for `undefined`: r3f assigns
  // props onto the instance, and handing back undefined leaves the last
  // function attached rather than restoring the class default — the mesh would
  // stay permanently un-hittable.
  return useMemo(() => surfaceHitRegion(state), [state])
}
