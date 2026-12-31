// Surface controller — the internal controller below the public Surface wrappers.
//
// The law: the root owns IDENTITY; it owns no pixels and no source. It
// decides nothing about where anything is drawn, which is what lets the
// same declaration serve three wirings — a page tree tunnelling a mesh
// inward, a scene tree portalling content outward, and two trees connected
// by a handle. Which of the three is in play is read from where the root
// stands (an R3F host above it or not), never from a prop: a caller who
// could assert the wrong one would get a Surface that renders nowhere and
// says nothing.
//
// The fault behind the host tick, 2026-08-16: the protocol was advanced
// from the root's own `requestAnimationFrame`. On a `frameloop="demand"`
// Canvas that loop kept running while the renderer slept, so a crossing
// completed — readiness settled, the page released — in frames that were
// never drawn, and the DOM disappeared under a canvas showing the previous
// second. The protocol now advances only from the host's single frame
// callback, so protocol time and renderer time cannot diverge.
//
// Ownership: this component owns the handle's controller claim, the part
// ledger, and the protocol tick. It owns no mesh, no material, and no
// placement.

import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { trackPointerPlace, type SurfacePartId } from '@munari/core'
import {
  useSurfaceStore,
  surfaceStoreOf,
  type SurfaceControls,
  type SurfaceHandle,
  type SurfaceStore,
} from './surfaceHandle'
import { useSurfaceController, useSurfaceControls } from './surfaceController'
import {
  SurfaceHandleContext,
  SurfaceRootContext,
  nextSurfaceInstanceId,
  type SurfaceRootValue,
  type SurfaceWiring,
} from './surfaceContext'
import { ambiguousCanvasMessage, conflictingCanvasMessage } from './canvasHostRegistry'
import { surfaceCanvasHosts, type SurfaceCanvasId, type SurfaceHost } from './surfaceHostRegistry'
import { usePageCanvasHost } from './usePageCanvasHost'
import { useSurfaceHostContext } from './surfaceHostContext'
import { watchSurfaceValidation } from './surfaceValidation'
import { supportsCapture, warnCaptureUnavailableOnce } from './surfaceSupport'
import { rootSurfaceStatus, type SurfaceRefusalCode } from './surfaceStatus'
import { noteBrowserRefusalChange, registerBrowserRefusal } from './browserRefusal'
import { useHeldEffectList } from '../../lib/effectList'
import { listedEffects, type SurfaceEffectList } from './surfaceEffect'
import { isDevelopmentRuntime } from '../../lib/developmentRuntime'
import type { SurfaceSize, SurfaceSourceRuntime } from './surfaceSourceRuntime'

/**
 * Everything true of a Surface however its content arrives.
 *
 * `renderIn` and the callbacks are HERE and nowhere else: one
 * declaration writes what the Surface is doing, so a handle created above
 * cannot disagree with the root presenting it.
 */
interface SurfaceControlledProps extends SurfaceControls {
  /** Matches a SurfaceCanvas id; omit it for the unnamed default host. */
  canvasId?: SurfaceCanvasId
  effects?: SurfaceEffectList
  authorIntent?: { requestedInScene: boolean; reason: SurfaceRefusalCode | null }
  children?: React.ReactNode
}

/** A name for this Surface, or a handle that already has one. Never both. */
export type SurfaceIdentityProps =
  | {
      /** A handle created elsewhere, for this Surface to use. */
      surface: SurfaceHandle
      name?: never
    }
  | { surface?: never; name?: string }

export type SurfaceProps = SurfaceControlledProps & SurfaceIdentityProps

export function SurfaceRoot({
  surface,
  name,
  canvasId,
  effects,
  authorIntent,
  renderIn,
  onPresentationChange,
  onMotionComplete,
  onFreezeChange,
  onReady,
  onError,
  children,
}: SurfaceProps) {
  const ownStore = useSurfaceStore(name)
  const store: SurfaceStore = surface ? surfaceStoreOf(surface) : ownStore
  const { canControl, controllerActive } = useSurfaceController(store, onError)
  useSurfaceControls(store, {
    renderIn,
    onPresentationChange,
    onMotionComplete,
    onFreezeChange,
    onReady,
    onError,
  }, canControl, controllerActive)
  const [intentOwner] = useState(() => Symbol())
  const requestedInScene = authorIntent?.requestedInScene
  const reason = authorIntent?.reason ?? null
  useLayoutEffect(() => {
    if (!canControl() || requestedInScene === undefined) return
    store.setAuthorIntent(intentOwner, requestedInScene, reason)
    if (requestedInScene && !store.getState().supported && isDevelopmentRuntime()) warnCaptureUnavailableOnce()
    return () => store.clearAuthorIntent(intentOwner)
  }, [store, canControl, intentOwner, requestedInScene, reason])

  // Tracked from the ROOT, not only the presenter: a presenter mounted at
  // press time (flight-only meshes) installs its tracker after the last
  // trusted event, so the arrival burst read a null place and a still
  // pointer lost its hover across the flip (2026-08-20). Ref-counted, so
  // doubling up with the presenter's own tracker costs nothing.
  useEffect(() => {
    if (canControl()) return trackPointerPlace()
  }, [canControl])

  const contextHost = useSurfaceHostContext()
  const wiring: SurfaceWiring = contextHost ? 'canvas' : 'page'
  const host = useResolvedHost(store, wiring, contextHost, canvasId, canControl)

  useEffect(() => {
    if (canControl()) host?.invalidate()
  }, [host, renderIn, canControl])

  useLayoutEffect(() => {
    if (!canControl()) return
    const sync = () => store.setRendererAvailable(host?.available() ?? false, host?.mounted() ? host.unavailableReason() : 'canvas-missing')
    const release = host?.subscribeRuntime(sync)
    sync()
    return release
  }, [host, store, canControl])

  useEffect(() => {
    if (canControl()) return watchSurfaceValidation(store, host)
  }, [store, host, canControl])

  useLayoutEffect(() => {
    const unregister = registerBrowserRefusal(() => rootSurfaceStatus(store.getStatus(), supportsCapture()).reason)
    const unsubscribe = store.subscribe(noteBrowserRefusalChange)
    return () => { unsubscribe(); unregister() }
  }, [store])

  useEffect(() => {
    if (!host || !canControl()) return
    let claim: (() => void) | null = null
    const reconcile = () => {
      if (store.hasProtocolWork()) claim ??= host.claimWork()
      else { claim?.(); claim = null }
    }
    const releaseWork = store.subscribeWork(() => { reconcile(); host.invalidate() })
    const landingHeld = () => host.landings().some((landing) => landing.surface === store && landing.withheld)
    const releaseTick = host.registerTick((dtMs) => { try { store.tick(dtMs, landingHeld()) } finally { reconcile() } })
    reconcile()
    return () => { releaseWork(); releaseTick(); claim?.() }
  }, [host, store, canControl])

  // A part whose presenter has not mounted, such as one in a suspended subtree,
  // still shows its page copy and will lift, so the landing pass keeps a Surface
  // below from drawing over it (decisions.md #122).
  useEffect(() => {
    if (!host || !canControl()) return
    return host.registerPageHold({
      surface: store,
      parts: () => {
        const lifting = store.getState().requested === 'canvas' && store.holdsPage() && store.canPrepareCanvas()
        return lifting ? store.partsAwaitingPresenter().flatMap((id) => store.part(id) ?? []) : []
      },
    })
  }, [host, store, canControl])

  // Minted per root instance, never derived from `name`. Two unnamed
  // Surfaces are two identities and their cross-tree registrations have to
  // say so; a Strict Mode remount mints a second one, which is correct —
  // the replacement's registrations are its own.
  const [instanceId] = useState(nextSurfaceInstanceId)

  const [measured, setMeasured] = useState<ReadonlyMap<SurfacePartId, SurfaceSize | null>>(
    () => new Map(),
  )
  const reportMeasuredSize = useCallback((id: SurfacePartId, next: SurfaceSize | null) => {
    setMeasured((current) => {
      if (current.get(id) === next) return current
      const copy = new Map(current)
      copy.set(id, next)
      return copy
    })
  }, [])

  const ownEffects = listedEffects(effects)
  const [hasListedEffects, setHasListedEffects] = useState(false)
  if (ownEffects.length > 0 && !hasListedEffects) setHasListedEffects(true)
  // A Surface that never listed an effect does not render again when it lands.
  const canvasShows = useSyncExternalStore(store.subscribe, () => hasListedEffects && store.getState().presented === 'canvas', () => false)
  const isLanding = canvasShows && renderIn !== 'canvas'
  const heldEffects = useHeldEffectList(ownEffects, isLanding)
  const root = useMemo<SurfaceRootValue>(
    () => ({
      store,
      controllerActive,
      handle: store.handle,
      host,
      canvasId,
      name: store.name,
      instanceId,
      wiring,
      effects: heldEffects,
      reportMeasuredSize,
      measuredSize: (id) => measured.get(id) ?? null,
      partRuntime: (id): SurfaceSourceRuntime | null => store.part(id)?.runtime ?? null,
    }),
    [
      store,
      controllerActive,
      host,
      canvasId,
      instanceId,
      wiring,
      heldEffects,
      reportMeasuredSize,
      measured,
    ],
  )
  const handleValue = useMemo(() => ({ handle: store.handle, store }), [store])

  return (
    <SurfaceHandleContext value={handleValue}>
      <SurfaceRootContext value={root}>{children}</SurfaceRootContext>
    </SurfaceHandleContext>
  )
}

/**
 * The host this root presents in.
 *
 * Inside a Canvas the answer is the one above; outside, it is looked up by
 * name. The ambiguity fault — several mounted Canvases and no `canvasId` prop
 * — is reported once per resolution rather than silently resolved, because
 * picking one produces a Surface that renders in the wrong canvas and
 * nothing anywhere says so.
 */
function useResolvedHost(
  store: SurfaceStore,
  wiring: SurfaceWiring,
  contextHost: SurfaceHost | null,
  canvasId: SurfaceCanvasId | undefined,
  canControl: () => boolean,
): SurfaceHost | null {
  // A Surface born while a duplicate Canvas stands resolves null and reports the fault below.
  const pageHost = usePageCanvasHost(surfaceCanvasHosts, canvasId, wiring === 'page')
  const conflict = wiring === 'canvas' && canvasId !== undefined && canvasId !== contextHost?.id
  const resolved = conflict ? null : wiring === 'canvas' ? contextHost : pageHost
  useEffect(() => {
    if (!canControl()) return
    if (conflict) {
      store.reportError(new Error(conflictingCanvasMessage(canvasId, contextHost?.id)))
      return
    }
    if (wiring === 'canvas' || resolved) return
    store.reportError(new Error(ambiguousCanvasMessage(store.name)))
  }, [wiring, resolved, store, conflict, canvasId, contextHost, canControl])
  return resolved
}
