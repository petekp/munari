// Exclusive content — the engine checks whether it can warm a copy while
// leaving the original subtree and its controls on the page.

import { captureEngine, crossingRequest, type CrossingState } from '@munari/core'
import { snapshotSubtreeKind } from '../primitives/domSnapshot'
import { resolveSurfaceScale } from './surfaceDom'
import { readSurfaceDevicePixelRatio } from '../primitives/surface/surfaceDevicePixelRatio'
import type { SurfaceHoldState } from './surfaceResources'
import type { SurfaceStatusCode } from '../primitives/surface/surfaceStatus'

function videoCaptureRefusal(root: HTMLElement): SurfaceStatusCode | null {
  if (!captureEngine().native) return 'video-capture-engine'
  if (!('moveBefore' in root)) return 'video-move-unavailable'
  return root.querySelector('video[controls]') ? 'video-controls' : null
}

export function observeExclusiveContent(
  liveNode: HTMLElement,
  state: SurfaceHoldState,
  update: () => void,
  refreshSnapshot: () => void,
): () => void {
  let cancelled = false
  let loadingVideo = false
  const contentChanged = () => {
    const canPrepareVideo = snapshotSubtreeKind(liveNode) === 'video' && videoCaptureRefusal(liveNode) === null
    if (canPrepareVideo && !loadingVideo && !state.video) {
      loadingVideo = true
      queueMicrotask(() => {
        if (cancelled) return
        void import('./surfaceVideoSnapshot').then(({ createVideoPreparation }) => {
          if (cancelled) return
          state.video = createVideoPreparation(liveNode, update, () => {
            state.captureSnapshot?.remove()
            state.captureSnapshot = null
          }, refreshSnapshot)
          update()
        }, () => {
          if (cancelled) return
          state.videoLoadFailed = true
          update()
        })
      })
    }
    state.video?.observeTracks()
    update()
  }
  const observer = new MutationObserver(records => {
    const affected = records.some(record => record.type === 'attributes' ||
      [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element && snapshotSubtreeKind(node) !== 'plain'))
    if (affected) contentChanged()
  })
  observer.observe(liveNode, { childList: true, subtree: true, attributeFilter: ['is', 'controls', 'form', 'name', 'type'] })
  contentChanged()
  return () => {
    cancelled = true
    observer.disconnect()
    state.video?.dispose()
    state.video = null
    state.videoLoadFailed = false
  }
}

export function exclusiveContentRefusal(
  root: HTMLElement | null,
  state: SurfaceHoldState | null,
  pageHeld: boolean,
  props: { readonly exclusive: boolean; readonly resolution: 'auto' | 'max' | number; readonly size: readonly [number, number] },
): SurfaceStatusCode | null {
  if (!props.exclusive) return null
  if (!root || !state) return 'preparing'
  const kind = snapshotSubtreeKind(root)
  if (kind !== 'plain' && kind !== 'video') {
    state.video?.cancel()
    return kind === 'opaque' ? 'unsupported-content' : kind
  }
  const videoRefusal = kind === 'video' ? videoCaptureRefusal(root) : null
  if (videoRefusal) {
    state.video?.cancel()
    return videoRefusal
  }
  if (state.video) return state.video.refusal(pageHeld, pageHeld ? resolveSurfaceScale(props.resolution, props.size, readSurfaceDevicePixelRatio()) : 1)
  if (kind === 'plain') return null
  return state.videoLoadFailed ? 'video-preparation-unavailable' : 'preparing'
}

export function requestGpuCrossing(
  current: CrossingState,
  wantGl: boolean,
  state: SurfaceHoldState | null,
): CrossingState {
  const next = crossingRequest(current, wantGl)
  const wakeWarmUp = next === current && next.phase === 'lifting' && !state?.captureSnapshot
  return wakeWarmUp ? { ...next, liftStartMs: null } : next
}
