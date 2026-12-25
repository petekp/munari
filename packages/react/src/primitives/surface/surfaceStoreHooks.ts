// Surface store hooks — the React readers of one Surface's store: refresh,
// status, freeze, driver and motion. Each takes a handle or the enclosing
// Surface. All but the driver throw when they have neither.
//
// The law: a driver decides HOW the crossing moves, never whether the page
// may let go. The lift gate and the exact-zero landing are the protocol's;
// the shape of the motion between them is the scene's,
// which is what lets a card fly on real physics instead of a duration
// somebody guessed.
//
// Ownership: useSurfaceDriver owns the driver's installation and its removal.
// The step function is read through a ref, so a scene may pass a fresh closure
// every render — reinstalling per render would restart the motion every commit.

import { use, useEffect, useMemo, useSyncExternalStore } from 'react'
import { useLatest } from '../useLatest'
import { SurfaceHandleContext } from './surfaceContext'
import { surfaceStoreOf, type SurfaceHandle, type SurfaceStore } from './surfaceHandle'
import { rootSurfaceStatus, type SurfaceStatus, type SurfaceViewDestination } from './surfaceStatus'
import { useCaptureSupport } from './surfaceSupport'

/** The explicit handle's store, else the enclosing Surface's, else null. */
function useSurfaceStoreOf(surface?: SurfaceHandle): SurfaceStore | null {
  const context = use(SurfaceHandleContext)
  return surface ? surfaceStoreOf(surface) : (context?.store ?? null)
}

export function useRequiredSurfaceStore(hook: string, surface?: SurfaceHandle) {
  const store = useSurfaceStoreOf(surface)
  if (!store) throw new Error(`${hook} needs a Surface handle or an enclosing Surface.`)
  return store
}

/**
 * Returns a function that captures the enclosing Surface again, or the one
 * whose handle you pass.
 */
export function useSurfaceRefresh(surface?: SurfaceHandle): () => void {
  return useRequiredSurfaceStore('useSurfaceRefresh', surface).refresh
}

export function useSurfaceStatus(surface?: SurfaceHandle): SurfaceStatus {
  const store = useRequiredSurfaceStore('useSurfaceStatus', surface)
  const browserSupported = useCaptureSupport()
  const snapshot = useSyncExternalStore(store.subscribe, store.getStatus, store.getStatus)
  return useMemo(() => rootSurfaceStatus(snapshot, browserSupported), [snapshot, browserSupported])
}

/** Whether the Surface's content is frozen for the scene: `onFreezeChange` as React state. */
export function useFreezeSurface(surface?: SurfaceHandle): boolean {
  const store = useRequiredSurfaceStore('useFreezeSurface', surface)
  return useSyncExternalStore(store.subscribeFreeze, store.isFrozen, store.isFrozen)
}

export interface SurfaceDriverFrame { readonly dtMs: number; readonly progress: number; readonly target: SurfaceViewDestination }
export type SurfaceDriverStep = (frame: SurfaceDriverFrame) => number
export interface SurfaceMotionFrame { readonly dtMs:number; readonly position:number; readonly target:0|1; readonly scenePresented:boolean }

/**
 * Replaces the built-in animation of the enclosing Surface, or of the handle
 * you pass: `step` returns each frame's progress, 0 (page) to 1 (scene). `null`
 * restores it.
 */
export function useSurfaceDriver(step: SurfaceDriverStep | null, surface?: SurfaceHandle) {
  const store = useSurfaceStoreOf(surface)
  const stepRef = useLatest(step)
  const driving = step !== null

  useEffect(() => {
    if (!store || !driving) return
    store.drive((frame) =>
      stepRef.current?.({ ...frame, target: frame.target === 'canvas' ? 'scene' : 'page' }) ?? frame.progress)
    return () => store.drive(null)
  }, [store, driving, stepRef])
}

export function useSurfaceMotion(step: (frame: SurfaceMotionFrame) => number, surface?: SurfaceHandle) {
  const store = useRequiredSurfaceStore('useSurfaceMotion', surface)
  useSurfaceDriver(frame => step({ dtMs:frame.dtMs, position:frame.progress, target:frame.target === 'scene' ? 1 : 0, scenePresented:store.getStatus().presentation === 'scene' }), surface)
  return useMemo(()=>({get:()=>store.motionProgress()}),[store])
}
