// Surface status reporter — /gpu's observation of one Surface, built into the
// status both entries share (`primitives/surface/surfaceStatus.ts`).
//
// The law: a refusal is reported whenever it is known, at rest too, in this
// order: capture, renderer, residency, content, material. Residency's refusal
// is `liveFallback` holding the Surface on the page, which outranks a content
// refusal on both bindings. A wait is named only
// while the Surface is asked into the scene and still shows its page.

import { useCallback, useMemo, useRef } from 'react'
import { captureAvailable, captureEngine } from '@munari/core'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'
import { runCallback } from '../primitives/surface/runCallback'
import {
  isSurfaceWaitCode, sameSurfaceStatus, surfaceStatus,
  type SurfaceRefusalCode, type SurfaceStatus, type SurfaceStatusCode, type SurfaceViewPresentation,
} from '../primitives/surface/surfaceStatus'
import { rendererFallback, type GpuRendererStatus } from './host'
import type { SurfaceGpuState } from './surfaceResources'

export interface SurfaceStatusObservation {
  readonly requested: boolean
  readonly presentation: SurfaceViewPresentation
  readonly sceneReady: boolean
  readonly isTransitioning: boolean
  readonly refusal: SurfaceStatusCode | null
  readonly residency: SurfaceStatusCode
  readonly renderer: GpuRendererStatus
  readonly materialRefusal: MaterialRefusal | null
  readonly copyBehind: boolean
  readonly directMediaActive?: boolean
}

export type MaterialRefusal = Extract<SurfaceRefusalCode, 'material-unavailable' | 'material-attributes-missing'>

/**
 * Why a Surface's material cannot draw, or null while it can. 'material-unavailable': code or a texture it
 * needs failed to load, or its material rejected, and no earlier material that is ready stands in for it. 'material-attributes-missing':
 * its ready material reads a vertex attribute the scene's `onFrame` left unset (decisions.md #137). Such a Surface
 * claims no frames while it lifts, and never lands, so the landing law does not wait for it (decisions.md #111).
 */
export function materialRefusal(
  state: Pick<SurfaceGpuState<unknown>, 'materialSlot' | 'attributesMissing'>, finishUnavailable: boolean,
): MaterialRefusal | null {
  const slot = state.materialSlot
  const unavailable = finishUnavailable || slot?.rejected === true || slot?.material.unavailable?.() === true
  if (unavailable && !slot?.material.isReady()) return 'material-unavailable'
  return slot && state.attributesMissing === slot ? 'material-attributes-missing' : null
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

type StatusCallback = (status: SurfaceStatus) => void

interface StatusSubscription {
  read: () => SurfaceStatusObservation
  notify: StatusCallback
  previous?: SurfaceStatus
  scheduled?: boolean
}

export function resolveGpuSurfaceStatus(observed: SurfaceStatusObservation): SurfaceStatus {
  const { requested, presentation, renderer, refusal, residency } = observed
  const directMedia = observed.directMediaActive === true
  const captureReady = directMedia || captureAvailable()
  const contentRefusal = refusal && !isSurfaceWaitCode(refusal) ? refusal : null
  const residencyRefusal = isSurfaceWaitCode(residency) ? null : residency
  return surfaceStatus({
    requestedInScene: requested,
    presentation,
    sceneReady: renderer === 'ready' && observed.sceneReady,
    isTransitioning: renderer === 'ready' && observed.isTransitioning,
    engine: directMedia ? 'direct-media' : captureReady ? captureEngine().name : null,
    copyBehind: observed.copyBehind,
    refusal: !captureReady
      ? 'capture-unavailable'
      : rendererFallback(renderer) ?? residencyRefusal ?? contentRefusal ?? observed.materialRefusal,
    wait: residency === 'offscreen' ? 'offscreen' : renderer === 'canvas-missing' ? 'canvas-missing' : null,
  })
}

function publishStatus(subscription: StatusSubscription): void {
  const status = resolveGpuSurfaceStatus(subscription.read())
  const previous = subscription.previous
  if (previous && sameSurfaceStatus(previous, status)) return
  subscription.previous = status
  runCallback(() => subscription.notify(status))
}

export interface SurfaceStatusReporter {
  /** Publishes the status in a microtask, so changes made in one task report once. */
  readonly schedule: () => void
  /** Publishes the status now, for a caller whose next step lets the page read it. */
  readonly deliver: () => void
}

export function useSurfaceStatusReporter(
  read: () => SurfaceStatusObservation,
  onStatusChange: StatusCallback | undefined,
): SurfaceStatusReporter {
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
  const deliver = useCallback(() => {
    const subscription = active.current
    if (subscription) publishStatus(subscription)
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

  return useMemo(() => ({ schedule, deliver }), [schedule, deliver])
}

export interface PresentationReporter {
  readonly mounted: boolean
  reported: SurfaceViewPresentation
  readonly presentation: () => SurfaceViewPresentation
  readonly props: { readonly onPresentationChange?: (presentation: SurfaceViewPresentation) => void }
  readonly hold: { readonly video: unknown }
  readonly requestPresentation: () => void
  readonly publishStatus: () => void
}

export function reportSurfacePresentation(surface: PresentationReporter): void {
  const next = surface.presentation()
  if (!surface.mounted || next === surface.reported) return
  surface.reported = next
  runCallback(() => surface.props.onPresentationChange?.(next))
  if (next !== 'scene' && surface.hold.video) surface.requestPresentation()
  surface.publishStatus()
}
