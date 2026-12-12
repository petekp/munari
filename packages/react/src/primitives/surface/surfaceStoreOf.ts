// Handle-to-store link — the private store behind each public Surface handle.

import type { SurfaceHandle, SurfaceStore } from './surfaceHandleTypes'

// The handle a consumer holds is deliberately just `progress` — nothing in
// it can drive the protocol behind the components' backs. The components
// themselves need the store, and they have only the handle, so the link
// lives here rather than as a field. Weak, so a handle that goes out of
// scope takes its store with it.
const storeByHandle = new WeakMap<SurfaceHandle, SurfaceStore>()

/** Links a handle to the store that made it. */
export function linkSurfaceStore(handle: SurfaceHandle, store: SurfaceStore): void {
  storeByHandle.set(handle, store)
}

/** The private half of a handle. Throws for anything Munari did not make. */
export function surfaceStoreOf(handle: SurfaceHandle): SurfaceStore {
  const store = storeByHandle.get(handle)
  if (!store) {
    throw new Error(
      'munari: this is not a Surface handle. Handles come from useSurfaceHandle() or ' +
        'from a <Surface> root; an object shaped like one carries no identity.',
    )
  }
  return store
}
