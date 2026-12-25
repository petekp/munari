// Surface capture scale — the density a Surface part's capture is cut at, as
// React state, for a developer asking why a Surface looks soft in the scene.
//
// The law: the read is the source's granted density per axis, texels per CSS
// pixel, which is the store the texture holds. Every change to it re-cuts the
// store at once (decisions.md #44), so a re-cut is the one moment the read can
// move, and the only one it listens to. A paint lands far more often and never
// changes the density, so the read does not re-render on paints.
//
// The fault it exposes: a Surface.Mesh drawn at its default pose before any
// frame placed it proposed 0.196 x 0.276 for a card drawn 1:1, and the first
// scene frame sampled that capture (2026-12-13, decisions.md #129).
//
// Ownership: the source runtime owns the density; this module owns only the
// subscription and the snapshot React compares.

import { useMemo, useSyncExternalStore } from 'react'
import type { SurfacePartId } from '@munari/core'
import type { SurfaceHandle } from './surfaceHandle'
import { DEFAULT_PART } from './surfaceContext'
import { useRequiredSurfaceStore } from './surfaceStoreHooks'
import type { SurfaceCaptureScale } from './surfaceCaptureScaleTypes'

export type { SurfaceCaptureScale }

/**
 * Texture pixels per CSS pixel of a Surface part's content, on each axis. Null
 * until the part has a source. Text is sharp when this equals the canvas pixels
 * one CSS pixel covers where the mesh is drawn; lower is softer. For a Surface
 * drawn 1:1 over its page box, that is `useSurfaceDevicePixelRatio()` at the
 * default `quality`. When it matches and the Surface still looks soft, the pose
 * is probably off the pixel grid. Without a handle it reads the enclosing
 * Surface, and throws outside one.
 */
export function useSurfaceCaptureScale(
  surface?: SurfaceHandle,
  part: SurfacePartId = DEFAULT_PART,
): SurfaceCaptureScale | null {
  const store = useRequiredSurfaceStore('useSurfaceCaptureScale', surface)
  const read = useMemo(() => {
    let snapshot: SurfaceCaptureScale | null = null
    const getSnapshot = () => {
      const scale = store.part(part)?.runtime?.source.rasterScale() ?? null
      if (scale === null) snapshot = null
      else if (snapshot === null || snapshot[0] !== scale[0] || snapshot[1] !== scale[1]) snapshot = [scale[0], scale[1]]
      return snapshot
    }
    const subscribe = (listener: () => void) => {
      let leaveSource = () => {}
      const follow = () => {
        leaveSource()
        const source = store.part(part)?.runtime?.source
        const unsubscribe = source?.subscribeRecut(listener)
        leaveSource = () => { unsubscribe?.() }
      }
      follow()
      const leaveParts = store.subscribeParts(() => {
        follow()
        listener()
      })
      return () => {
        leaveParts()
        leaveSource()
      }
    }
    return { subscribe, getSnapshot }
  }, [store, part])
  return useSyncExternalStore(read.subscribe, read.getSnapshot, read.getSnapshot)
}
