// The Surface handle's React hooks — a handle created once per component,
// and the progress of the handle a presenter draws.
//
// The handle itself lives in surfaceHandle.ts and owns no React state.

import { use, useState } from 'react'
import { createSurfaceStore } from './surfaceHandle'
import { SurfaceHandleContext } from './surfaceContext'
import type { SurfaceHandle, SurfaceProgress, SurfaceStore } from './surfaceHandleTypes'

/**
 * Create explicit identity for separated wiring.
 *
 * The returned handle is stable for the component's lifetime, and `name` is
 * read once at creation: it names the handle rather than describing its
 * state. Pass the handle to the `<Surface>` that owns its view and callbacks.
 */
export function useSurfaceHandle(name?: string): SurfaceHandle {
  return useSurfaceStore(name).handle
}

/**
 * `useSurfaceHandle`, keeping the private store. The compound components use this;
 * consumers get the handle.
 */
export function useSurfaceStore(name?: string): SurfaceStore {
  // `name` is birth-only: the initializer runs once, so a caller renaming a
  // Surface does not rebuild the handle and drop every registration on it.
  const [store] = useState(() => createSurfaceStore(name))
  return store
}

/** The excursion, for a presenter or a custom material. */
export function useSurfaceProgress(handle?: SurfaceHandle): SurfaceProgress {
  const context = use(SurfaceHandleContext)
  const selected = handle ?? context?.handle
  if (!selected) {
    throw new Error('munari: useSurfaceProgress() needs a handle or an enclosing <Surface>.')
  }
  return selected.progress
}
