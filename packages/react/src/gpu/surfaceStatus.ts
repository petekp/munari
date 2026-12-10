// Surface status — the current presentation and the decision keeping a request on the page.

import { useCallback, useRef } from 'react'
import { captureAvailable } from '@munari/core'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'
import type { SurfacePresentation } from './surfaceDom'
import { rendererFallback, type GpuRendererStatus } from './host'
import type { SurfaceStatusCode } from './surfaceStatusMessages'
import type { SurfaceMaterialSlot } from './surfaceMaterialSlot'

export type { SurfaceStatusCode } from './surfaceStatusMessages'

export interface SurfaceStatusReason {
  readonly code: SurfaceStatusCode
}

export interface SurfaceStatus {
  readonly requestedInScene: boolean
  readonly presentation: SurfacePresentation | 'none'
  readonly reason: SurfaceStatusReason | null
}

export interface SurfaceStatusObservation {
  readonly requested: boolean
  readonly presentation: SurfaceStatus['presentation']
  readonly refusal: SurfaceStatusCode | null
  readonly residency: SurfaceStatusCode
  readonly renderer: GpuRendererStatus
  readonly materialFailed: boolean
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

type StatusCallback = (status: SurfaceStatus) => void

interface StatusSubscription {
  read: () => SurfaceStatusObservation
  notify: StatusCallback
  previous?: SurfaceStatus
  scheduled?: boolean
}

function surfaceStatusReason({ requested, presentation, renderer, refusal, residency, materialFailed }: SurfaceStatusObservation): SurfaceStatusCode | undefined {
  if (!requested || presentation === 'scene') return
  if (!captureAvailable()) return 'capture-unavailable'
  const failure = rendererFallback(renderer)
  if (failure) return failure
  if (refusal && refusal !== 'preparing') return refusal
  if (residency !== 'preparing' && residency !== 'canvas-missing') return residency
  if (renderer === 'canvas-missing') return renderer
  return materialFailed ? 'material-unavailable' : 'preparing'
}

function publishStatus(subscription: StatusSubscription): void {
  const observation = subscription.read()
  const { requested, presentation } = observation
  const reasonCode = surfaceStatusReason(observation)
  const previous = subscription.previous
  const unchanged = previous?.requestedInScene === requested && previous.presentation === presentation && previous.reason?.code === reasonCode
  if (unchanged) return
  const reason = reasonCode ? Object.freeze({ code: reasonCode }) : null
  const status = Object.freeze({ requestedInScene: requested, presentation, reason })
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
