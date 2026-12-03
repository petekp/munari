// Surface status — the current presentation and the decision keeping a request on the page.

import { useCallback, useRef } from 'react'
import { captureAvailable } from '@munari/core'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'
import type { SurfacePresentation } from './surfaceDom'
import { rendererFallback, type GpuRendererStatus } from './host'
import type { GpuMaterial } from './webgpu'
import type { SurfaceStatusCode } from './surfaceStatusMessages'

export type { SurfaceStatusCode } from './surfaceStatusMessages'


export interface SurfaceStatusReason {
  readonly code: SurfaceStatusCode
}

export interface SurfaceStatus {
  readonly requestedInScene: boolean
  readonly presentation: SurfacePresentation | 'none'
  readonly reason: SurfaceStatusReason | null
}

function observeSurfaceStatus(
  previous: SurfaceStatus | null,
  requestedInScene: boolean,
  presentation: SurfaceStatus['presentation'],
  code: SurfaceStatusCode,
): SurfaceStatus {
  const reasonCode = requestedInScene && presentation !== 'scene' ? code : undefined
  const unchanged = previous && previous.requestedInScene === requestedInScene && previous.presentation === presentation && previous.reason?.code === reasonCode
  if (unchanged) return previous
  const reason = reasonCode ? Object.freeze({ code: reasonCode }) : null
  return Object.freeze({ requestedInScene, presentation, reason })
}

export interface SurfaceStatusObservation {
  readonly requested: boolean
  readonly presentation: SurfaceStatus['presentation']
  readonly refusal: SurfaceStatusCode | null
  readonly residency: SurfaceStatusCode
  readonly renderer: GpuRendererStatus
  readonly material: GpuMaterial | null
}

function createSurfaceStatusReporter(callback: (status: SurfaceStatus) => void) {
  let notify: typeof callback | null = callback
  let previous: SurfaceStatus | null = null
  let read: (() => SurfaceStatusObservation) | null = null
  let watchedMaterial: GpuMaterial | null = null
  let failedMaterial: GpuMaterial | null = null
  let scheduled = false

  const publish = () => {
    scheduled = false
    if (!notify || !read) return
    const { requested, presentation, refusal, residency, renderer, material } = read()
    if (material !== watchedMaterial) {
      watchedMaterial = material
      failedMaterial = null
      if (material) void material.ready.then(undefined, () => {
        if (watchedMaterial !== material || material.isReady()) return
        failedMaterial = material
        schedule()
      })
    }

    const waiting = residency === 'canvas-missing' || residency === 'preparing'
    const residencyReason = waiting ? renderer === 'canvas-missing' ? renderer : 'preparing' : residency
    const reason = refusal && refusal !== 'preparing' ? refusal : residencyReason
    const failure = rendererFallback(renderer)
    const code = requested && !captureAvailable() ? 'capture-unavailable' : failure ??
      (failedMaterial && reason === 'preparing' ? 'material-unavailable' : reason)
    const snapshot = observeSurfaceStatus(previous, requested, presentation, code)
    if (snapshot === previous) return
    previous = snapshot
    notify(snapshot)
  }

  const schedule = () => {
    if (scheduled) return
    scheduled = true
    queueMicrotask(publish)
  }

  return {
    update(observe: () => SurfaceStatusObservation) {
      read = observe
      schedule()
    },
    dispose() {
      notify = null
      read = null
      watchedMaterial = null
      failedMaterial = null
    },
  }
}

export function useSurfaceStatusReporter(
  observe: boolean,
  read: () => SurfaceStatusObservation,
  onStatusChange: ((status: SurfaceStatus) => void) | undefined,
): () => void {
  const reporter = useRef<ReturnType<typeof createSurfaceStatusReporter> | null>(null)
  const notify = useRef(onStatusChange)
  const readCurrent = useRef(read)

  useIsoLayoutEffect(() => {
    notify.current = onStatusChange
    if (readCurrent.current === read) return
    readCurrent.current = read
    reporter.current?.update(read)
  }, [onStatusChange, read])

  useIsoLayoutEffect(() => {
    if (!observe) return
    const next = createSurfaceStatusReporter(status => notify.current?.(status))
    reporter.current = next
    next.update(readCurrent.current)
    return () => {
      reporter.current = null
      next.dispose()
    }
  }, [observe])

  return useCallback(() => reporter.current?.update(readCurrent.current), [])
}
