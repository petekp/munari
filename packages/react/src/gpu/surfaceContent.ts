// Exclusive content — the engine checks whether it can warm a copy while
// leaving the original subtree and its controls on the page.

import { captureEngine, crossingRequest, type CrossingState } from '@munari/core'
import { snapshotSubtreeKind } from '../primitives/domSnapshot'
import { resolveInitialScale } from './surfaceDom'
import type { SurfaceHoldState } from './surfaceResources'

export function observeExclusiveContent(
  liveNode: HTMLElement,
  state: SurfaceHoldState,
  update: () => void,
  refreshSnapshot: () => void,
): () => void {
  let cancelled = false
  let loadingVideo = false
  const contentChanged = () => {
    const canPrepareVideo = captureEngine().native && 'moveBefore' in liveNode &&
      snapshotSubtreeKind(liveNode) === 'video' && !liveNode.querySelector('video[controls]')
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
        }, () => {})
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
  }
}

export function canCaptureExclusiveContent(
  root: HTMLElement | null,
  state: SurfaceHoldState | null,
  pageHeld: boolean,
  props: { readonly exclusive: boolean; readonly resolution: 'auto' | 'max' | number; readonly size: readonly [number, number] },
): boolean {
  if (!props.exclusive) return true
  if (!root || !state) return false
  const kind = snapshotSubtreeKind(root)
  if (kind === 'opaque') {
    state.video?.cancel()
    return false
  }
  if (state.video) return state.video.allow(pageHeld, pageHeld ? resolveInitialScale(props.resolution, props.size) : 1)
  return kind === 'plain'
}

export function requestGpuCrossing(
  current: CrossingState,
  wantGl: boolean,
  state: SurfaceHoldState | null,
): CrossingState {
  const next = crossingRequest(current, wantGl)
  const wakeWarmUp = next === current && next.phase === 'lifting' && !state?.captureSnapshot
  return wakeWarmUp ? { ...next, heldMs: 0 } : next
}
