// Surface status reporter — /gpu's observation of one Surface, built into the
// status both entries share (`primitives/surface/surfaceStatus.ts`).
//
// The law: a refusal is reported whenever it is known, at rest too, in this
// order: capture, renderer, residency, content, material. Residency's refusal
// is `liveFallback` holding the Surface on the page, which outranks a content
// refusal on both bindings (docs/observing-a-surface.md). A wait is named only
// while the Surface is asked into the scene and still shows its page.

import { useCallback, useRef } from 'react'
import { captureAvailable, captureEngine, type CrossingState } from '@munari/core'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'
import {
  isSurfaceWaitCode, sameSurfaceStatus, surfaceStatus,
  type SurfaceStatus, type SurfaceStatusCode, type SurfaceViewPresentation,
} from '../primitives/surface/surfaceStatus'
import { rendererFallback, type GpuRendererStatus } from './host'
import type { SurfaceMaterialSlot } from './surfaceMaterialSlot'

export interface SurfaceStatusObservation {
  readonly requested: boolean
  readonly presentation: SurfaceViewPresentation
  readonly sceneReady: boolean
  readonly isTransitioning: boolean
  readonly refusal: SurfaceStatusCode | null
  readonly residency: SurfaceStatusCode
  readonly renderer: GpuRendererStatus
  readonly materialFailed: boolean
  readonly copyBehind: boolean
}

/**
 * Whether a Surface's material can never draw: its finish module failed to load, or
 * its material rejected, and no earlier material that is ready stands in for it.
 * Such a Surface reports 'material-unavailable', claims no frames while it lifts,
 * and never lands, so the landing law does not wait for it (decisions.md #111).
 */
export function materialFailed(slot: SurfaceMaterialSlot | null | undefined, finishUnavailable: boolean): boolean {
  return (finishUnavailable || slot?.rejected === true) && !slot?.material.isReady()
}

interface CrossingFacts {
  readonly inScene: boolean
  readonly pageHeld: boolean
  readonly crossing: { readonly ramp: number }
}

/** Is the Surface still moving toward where it was asked to be? The /gpu reading of root's `isChanging`. */
export function crossingUnsettled({ inScene, pageHeld, crossing }: CrossingFacts, exclusive: boolean): boolean {
  const holdSettled = !exclusive || pageHeld !== inScene
  return inScene ? crossing.ramp < 1 || !holdSettled : crossing.ramp > 0 || !holdSettled
}

const rampSettled = (ramp: number) => ramp === 0 || ramp === 1

/** Can this crossing step change `isTransitioning`? Only a phase change or a ramp reaching or leaving an end can. */
export function crossingStatusChanged(prev: CrossingState, next: CrossingState): boolean {
  return next.phase !== prev.phase || rampSettled(next.ramp) !== rampSettled(prev.ramp)
}

type StatusCallback = (status: SurfaceStatus) => void

interface StatusSubscription {
  read: () => SurfaceStatusObservation
  notify: StatusCallback
  previous?: SurfaceStatus
  scheduled?: boolean
}

export function resolveGpuSurfaceStatus(observed: SurfaceStatusObservation): SurfaceStatus {
  const { requested, presentation, renderer, refusal, residency } = observed
  const captureReady = captureAvailable()
  const contentRefusal = refusal && !isSurfaceWaitCode(refusal) ? refusal : null
  const residencyRefusal = isSurfaceWaitCode(residency) ? null : residency
  return surfaceStatus({
    requestedInScene: requested,
    presentation,
    sceneReady: renderer === 'ready' && observed.sceneReady,
    isTransitioning: renderer === 'ready' && observed.isTransitioning,
    engine: captureReady ? captureEngine().name : null,
    copyBehind: observed.copyBehind,
    refusal: !captureReady
      ? 'capture-unavailable'
      : rendererFallback(renderer) ?? residencyRefusal ?? contentRefusal ?? (observed.materialFailed ? 'material-unavailable' : null),
    wait: residency === 'offscreen' ? 'offscreen' : renderer === 'canvas-missing' ? 'canvas-missing' : null,
  })
}

function publishStatus(subscription: StatusSubscription): void {
  const status = resolveGpuSurfaceStatus(subscription.read())
  const previous = subscription.previous
  if (previous && sameSurfaceStatus(previous, status)) return
  subscription.previous = status
  subscription.notify(status)
}

export function useSurfaceStatusReporter(
  read: () => SurfaceStatusObservation,
  onStatusChange: StatusCallback | undefined,
): () => void {
  const active = useRef<StatusSubscription | null>(null)
  const observe = Boolean(onStatusChange)
  const schedule = useCallback(() => {
    const subscription = active.current
    if (!subscription || subscription.scheduled) return
    subscription.scheduled = true
    queueMicrotask(() => {
      if (active.current !== subscription) return
      subscription.scheduled = false
      publishStatus(subscription)
    })
  }, [])

  useIsoLayoutEffect(() => () => {
    active.current = null
  }, [observe])

  useIsoLayoutEffect(() => {
    if (!onStatusChange) return
    const subscription = active.current
    if (subscription) {
      subscription.notify = onStatusChange
      if (subscription.read === read) return
      subscription.read = read
    } else {
      active.current = { read, notify: onStatusChange }
    }
    schedule()
  }, [read, onStatusChange, schedule])

  return schedule
}
