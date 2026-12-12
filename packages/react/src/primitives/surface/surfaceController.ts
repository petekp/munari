// Surface controller hooks — the React side of a handle's controller ledger.
//
// One handle is declared by exactly one <Surface>. useSurfaceController
// claims the ledger with a token minted once per component instance, so a
// Strict Mode replay of the same component keeps its claim while a second
// declaration is refused. useSurfaceControls installs the presentation and
// callbacks of whichever declaration holds the claim.

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useLatest } from '../useLatest'
import type { SurfaceControls, SurfaceStore } from './surfaceHandleTypes'

let nextControllerToken = 0

/** Mint a controller token. Distinct per component instance, never reused. */
function mintControllerToken(): number {
  return ++nextControllerToken
}

/**
 * Install the controlled half of a Surface: presentation and callbacks.
 *
 * Callbacks are installed in the layout phase. A handle can
 * advance a frame between a commit and its passive effects, so a passive
 * effect misses exactly the transition the caller just asked for. A layout
 * effect finishes before the renderer can draw and keeps render pure. The
 * request is installed in the layout phase for the same reason.
 */
export function useSurfaceControls(store: SurfaceStore, controls: SurfaceControls, canControl?: () => boolean, requestActive = true): void {
  const {
    renderIn = 'page',
    onPresentationChange,
    onMotionComplete,
    onFreezeChange,
    onReady,
    onError,
  } = controls
  useLayoutEffect(() => {
    if (canControl && !canControl()) return
    store.setCallbacks({
      onPresentationChange,
      onMotionComplete,
      onFreezeChange,
      onReady,
      onError,
    })
    return () => store.setCallbacks({})
  }, [
    store,
    canControl,
    onPresentationChange,
    onMotionComplete,
    onFreezeChange,
    onReady,
    onError,
  ])

  useLayoutEffect(() => {
    // Without the controlled page declaration, an exclusive Surface would start as resident.
    if (!requestActive || (canControl && !canControl())) return
    store.request(renderIn)
  }, [store, renderIn, canControl, requestActive])
}

/** Only the winning declaration may install controller effects. Native markup remains renderable during SSR. */
export function useSurfaceController(store: SurfaceStore, onError?: (error: Error) => void) {
  const [token] = useState(mintControllerToken)
  const [controlledStore, setControlledStore] = useState<SurfaceStore | null>(null)
  const claim = useRef<{ store: SurfaceStore; acquired: boolean } | null>(null)
  const onErrorRef = useLatest(onError)
  const canControl = useCallback(() => claim.current?.store === store && claim.current.acquired, [store])
  useLayoutEffect(() => {
    const acquired = store.acquire(token)
    claim.current = { store, acquired }
    setControlledStore(acquired ? store : null)
    if (!acquired) {
      const error = new Error(
        `Surface${store.name ? ` "${store.name}"` : ''} already has a controller. ` +
          'One handle is declared by exactly one <Surface>; pass the handle to ' +
          '<Surface.Mesh surface={…}> for the other tree instead.',
      )
      if (onErrorRef.current) onErrorRef.current(error)
      else store.reportError(error)
      return
    }
    return () => {
      claim.current = null
      store.release(token)
      setControlledStore(current => current === store ? null : current)
    }
  }, [store, token, onErrorRef])
  return { canControl, controllerActive: controlledStore === store }
}
