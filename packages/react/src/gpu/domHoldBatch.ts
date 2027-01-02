// DOM hold batch — runs all Surface DOM holds queued during a frame's receipt
// flush in two phases (reads before writes) wrapped in `batchHoldTransitions`,
// keeping N simultaneous lifts to O(1) style/layout recalcs instead of O(N).
//
// Ownership: `webgpu.ts` wraps `flushReceipts` in `batchDomHolds`;
// `surfaceRuntime.ts` invokes `runSurfaceDomHold` through `gpuEngine.ts` so
// eager bundles pay zero bytes for hold batching.

import { batchHoldTransitions } from '@munari/core'
import { applyCaptureScale, slotCaptureScale, syncCaptureScale } from './surfaceCaptureScale'
import {
  prepareSurfaceDomHold,
  syncSurfaceDomHold,
  type PreparedDomHold,
  type SurfaceDomHoldParams,
} from './surfaceDomHold'
import type { SurfaceRuntime } from './surfaceRuntimeTypes'

export interface BatchedDomHold {
  readonly doc?: () => Document | undefined
  prepare(): void
  apply(reReadMotion: boolean): void
  syncScale?(): void
}

let activeDomHoldBatch: BatchedDomHold[] | null = null

function isolatedDomHold(run: () => void): void {
  try {
    run()
  } catch (err) {
    queueMicrotask(() => globalThis.reportError(err))
  }
}

/**
 * Runs `run`, then executes all queued DOM holds in two phases (all reads
 * before any writes) wrapped in `batchHoldTransitions` so N simultaneous
 * lifts trigger one style/layout update instead of O(N) interleaved recalcs.
 * Failures are isolated per task, and a focus change during `apply()` forces
 * subsequent tasks to re-prepare fresh state after synchronous `focusout` listeners.
 */
export function batchDomHolds(run: () => void): void {
  if (activeDomHoldBatch) {
    run()
    return
  }
  const queue: BatchedDomHold[] = []
  activeDomHoldBatch = queue
  try {
    run()
  } finally {
    activeDomHoldBatch = null
    if (queue.length > 0) {
      batchHoldTransitions(() => {
        for (const task of queue) isolatedDomHold(task.prepare)
        let invalidated = false
        let hasApplied = false
        for (const task of queue) {
          if (invalidated) isolatedDomHold(task.prepare)
          const doc = task.doc?.()
          const activeBefore = doc?.activeElement ?? null
          isolatedDomHold(() => task.apply(hasApplied))
          hasApplied = true
          if (doc && doc.activeElement !== activeBefore) invalidated = true
        }
        // Re-read auto capture scales after all holds write so `:has([data-munari-held])` shifts apply.
        for (const task of queue) {
          if (task.syncScale) isolatedDomHold(task.syncScale)
        }
      })
    }
  }
}

/** Runs `surface`'s DOM hold, scale sync, and body sync, batching when inside `batchDomHolds`. */
export function runSurfaceDomHold<T>(surface: SurfaceRuntime<T>, reportPresentation: () => void): void {
  const paramsOf = (captureRoot: HTMLDivElement): SurfaceDomHoldParams => {
    const { host, props } = surface.inputs
    return {
      host,
      phase: surface.crossing.phase,
      pageHeld: surface.pageHeld,
      resting: surface.resting,
      exclusive: props.exclusive,
      explicitSize: props.explicitSize,
      contentSize: props.size,
      pageNode: props.pageEl,
      holdNode: props.holdEl,
      standIn: surface.copy?.standIn ?? null,
      placeNode: props.placeEl,
      liveNode: props.liveRoot,
      captureRoot,
      state: surface.hold,
      source: surface.source,
      motion: { live: props.effectiveLive, shownReadAt: surface.gpu.shownReadAt },
      stopMotion: surface.copy?.motionStop() ?? null,
      rescale: () => syncCaptureScale(surface.source, host, surface.props),
    }
  }
  const applyHold = (prepared?: PreparedDomHold | null, scale?: number | null, activeBefore?: Element | null) => {
    const { captureRoot } = surface.inputs
    if (!captureRoot) {
      reportPresentation()
      return
    }
    syncSurfaceDomHold(paramsOf(captureRoot), prepared)
    reportPresentation()
    if (scale !== null && scale !== undefined) {
      const doc = captureRoot.ownerDocument
      const changedFocus = activeBefore !== undefined && doc.activeElement !== activeBefore
      const nextScale = changedFocus && surface.props.resolution === 'auto' ? slotCaptureScale(surface.props) : scale
      applyCaptureScale(surface.source, surface.inputs.host, nextScale)
    }
    surface.syncCaptureBody()
  }
  if (activeDomHoldBatch) {
    let prepared: PreparedDomHold | null = null
    let scale: number | null = null
    let activeBefore: Element | null = null
    activeDomHoldBatch.push({
      doc: () => surface.inputs.captureRoot?.ownerDocument ?? surface.inputs.props.pageEl?.ownerDocument,
      prepare() {
        const { captureRoot } = surface.inputs
        activeBefore = captureRoot?.ownerDocument.activeElement ?? null
        prepared = captureRoot ? prepareSurfaceDomHold(paramsOf(captureRoot)) : null
        scale = surface.source ? slotCaptureScale(surface.props) : null
      },
      apply: (reReadMotion) => {
        const fresh = reReadMotion && prepared ? { ...prepared, running: null } : prepared
        applyHold(fresh, scale, activeBefore)
      },
      syncScale: () => {
        if (surface.source && surface.props.resolution === 'auto' && surface.inputs.captureRoot?.isConnected) {
          applyCaptureScale(surface.source, surface.inputs.host, slotCaptureScale(surface.props))
        }
      },
    })
    return
  }
  const doc = surface.inputs.captureRoot?.ownerDocument
  applyHold(undefined, surface.source ? slotCaptureScale(surface.props) : null, doc?.activeElement ?? null)
}
