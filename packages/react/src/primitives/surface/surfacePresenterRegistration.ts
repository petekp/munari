// Presenter registration — how a Surface.Mesh enters and leaves its Surface's
// readiness ledger, and how it redraws when the page takes the Surface back.
//
// The law: the handoff cannot release the page until every registered
// presenter has proven a color-writing draw, and a mesh that leaves the scene
// gives up its presentation in the commit that removes it. React may run
// passive cleanups in a later task, after a paint, so registration lives in
// layout effects. No browser case can tell the two apart today, because the
// mesh's ref callback makes React run passive cleanups before the draw
// (m2, 2026-12-15, decisions.md #126).
//
// Ownership: SurfaceMesh owns the mesh and its draws; this module owns its
// entries in the store's ledgers and the redraw on a return outside a frame.

import { useLayoutEffect, useRef } from 'react'
import type * as THREE from 'three'
import type { RootState } from '@react-three/fiber'
import type { SurfacePartId } from '@munari/core'
import { drawBeforePaint } from '../canvasFrame'
import { meshOutOfView } from './surfaceCulling'
import type { SurfaceStore } from './surfaceHandle'

interface PresenterRegistration {
  store: SurfaceStore
  camera: THREE.Camera
  presenterKey: string
  partId: SurfacePartId
  presentation: 'auto' | 'manual'
  additionalParts: readonly SurfacePartId[]
}

/**
 * Register the presenter, its part and its sampled parts in layout effects,
 * and return the view report a draw calls with its mesh.
 */
export function useSurfacePresenterRegistration({ store, camera, presenterKey, partId, presentation, additionalParts }: PresenterRegistration) {
  // Registering here rather than at first draw is what makes a missing part
  // BLOCK a handoff instead of silently shortening the required set.
  // A culled mesh earns no receipt until it comes into view, so neither its
  // wait warning nor its Loading entry may name that evidence as missing.
  const outOfViewRef = useRef(false)
  useLayoutEffect(() => {
    if (presentation === 'manual') return
    outOfViewRef.current = false
    return store.registerPresenter(presenterKey)
  }, [store, presenterKey, presentation, additionalParts])
  // The part ledger covers what presenter registration cannot: a declared
  // part whose presenter never mounts at all. Naming the part here marks it
  // covered; a part no presenter ever names keeps holding the handoff.
  useLayoutEffect(() => {
    return presentation === 'manual'
      ? store.expectManualPresenter(partId)
      : store.registerPartPresenter(partId)
  }, [store, partId, presentation])
  useLayoutEffect(() => {
    if (!additionalParts.length) return
    if (presentation === 'manual') throw new Error('A manual pointer proxy cannot also report sampledParts. Declare them on the mesh that draws their pixels.')
    const releases = additionalParts.flatMap(id => [store.registerPartPresenter(id), store.registerManualPresenter(id)])
    return () => { for (const release of releases) release() }
  }, [store, presentation, additionalParts])
  return (mesh: THREE.Mesh) => {
    if (presentation === 'manual') return
    const state = store.getState()
    if (state.ready || state.requested !== 'canvas') return
    const out = meshOutOfView(mesh, camera)
    if (out === outOfViewRef.current) return
    outOfViewRef.current = out
    store.setPresenterInView(presenterKey, !out)
  }
}

/**
 * Redraw before the paint when the page takes the Surface back outside a
 * frame. Returns the flag each draw sets to whether it wrote color.
 */
export function usePageReturnRedraw(store: SurfaceStore, get: () => RootState, placedMesh: { current: unknown }) {
  const wroteColorRef = useRef(false)
  // The page can take the Surface back outside a frame: when its renderer
  // goes, or when another of its parts loses its presenter after this mesh
  // drew. Until the canvas draws again it still shows this mesh's last
  // color-writing draw over the page copy. A landing inside a frame draws
  // this mesh without color in that frame, which clears the flag before the
  // microtask reads it. Subscribed in a layout effect, like the registrations,
  // so a mesh that leaves stops listening in the commit that removes it (#126).
  // A mesh pointed at another Surface stays in the scene, so no removal draw
  // runs; it draws again itself, since it still shows the last Surface's color.
  // It stands where that Surface placed it until a frame places it again, so
  // it writes no color until then.
  const drawnStore = useRef(store)
  useLayoutEffect(() => {
    if (drawnStore.current !== store) {
      placedMesh.current = null
      if (wroteColorRef.current) drawBeforePaint(get)
    }
    drawnStore.current = store
    return store.subscribeHold(() => {
      if (!store.holdsPage() || !wroteColorRef.current) return
      queueMicrotask(() => { if (wroteColorRef.current && store.holdsPage()) drawBeforePaint(get) })
    })
  }, [store, get, placedMesh])
  return wroteColorRef
}
