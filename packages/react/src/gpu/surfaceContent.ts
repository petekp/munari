// Exclusive content — the engine checks whether it can warm a copy while
// leaving the original subtree and its controls on the page.

import { captureEngine, crossingRequest, keepLoading, lazyModule, withoutRestoredWrites, type CrossingState } from '@munari/core'
import { SVG_WINDOW_HANDLER_ATTRIBUTES } from '../primitives/copyContentKind'
import { snapshotSubtreeKind } from '../primitives/domSnapshot'
import { slotCaptureScale, type CaptureScaleProps } from './surfaceCaptureScale'
import { directMediaCandidate } from './directMediaCandidate'
import type { SurfaceHoldState } from './surfaceResources'
import type { SurfaceStatusCode } from '../primitives/surface/surfaceStatus'

const videoCode = lazyModule(() => import('./surfaceVideoSnapshot'), 'the video preparation code could not load, so a Surface with a video stays on the page.')
export const directMediaCode = lazyModule(() => import('./surfaceDirectMedia'), 'the direct media capture code could not load, so media Surfaces stay on the page.')

export { directMediaCandidate }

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
  let stopLoading = () => {}
  let stopReporting = () => {}
  const contentChanged = () => {
    const canPrepareVideo = snapshotSubtreeKind(liveNode) === 'video' && videoCaptureRefusal(liveNode) === null && !directMediaCandidate(liveNode)
    if (canPrepareVideo && !loadingVideo && !state.video) {
      loadingVideo = true
      queueMicrotask(() => {
        if (cancelled) return
        stopReporting = videoCode.subscribe(update)
        stopLoading = keepLoading(videoCode, ({ createVideoPreparation }) => {
          state.video = createVideoPreparation(liveNode, update, () => {
            state.captureSnapshot?.remove()
            state.captureSnapshot = null
          }, refreshSnapshot)
          update()
        })
      })
    }
    state.video?.observeTracks()
    update()
  }
  const observer = new MutationObserver(records => {
    // snapshotSubtreeKind reads only the final attributes, so no control state is part of what it read.
    const directMode = Boolean(state.directMedia) || Boolean(directMediaCandidate(liveNode))
    const affected = withoutRestoredWrites(records, () => true).some(record => record.type === 'attributes' ||
      [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element && (directMode || snapshotSubtreeKind(node) !== 'plain')))
    if (affected) contentChanged()
  })
  observer.observe(liveNode, { childList: true, subtree: true, attributeOldValue: true, attributeFilter: ['is', 'controls', 'form', 'name', 'type', ...SVG_WINDOW_HANDLER_ATTRIBUTES] })
  contentChanged()
  return () => {
    cancelled = true
    stopLoading()
    stopReporting()
    observer.disconnect()
    state.video?.dispose()
    state.video = null
  }
}

function directMediaContentRefusal(root: HTMLElement, state: SurfaceHoldState): SurfaceStatusCode | null | undefined {
  if (!directMediaCandidate(root)) return undefined
  const mod = directMediaCode.state()
  if (mod === 'unavailable') return 'capture-unavailable'
  if (mod === null) return 'preparing'
  return mod.directMediaContentRefusal(root, state)
}

export function exclusiveContentRefusal(
  root: HTMLElement | null,
  state: SurfaceHoldState | null,
  pageHeld: boolean,
  props: CaptureScaleProps & { readonly exclusive: boolean },
): SurfaceStatusCode | null {
  if (!props.exclusive) return null
  if (!root || !state) return 'preparing'
  const directRefusal = directMediaContentRefusal(root, state)
  if (directRefusal !== undefined) return directRefusal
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
  // The page keeps showing the content until its rules can style the copy a lift shows.
  const unstyled = pageHeld && state.names?.update() ? 'preparing' : null
  if (state.video) return state.video.refusal(pageHeld, pageHeld ? slotCaptureScale(props) : 1) ?? unstyled
  if (kind === 'plain') return unstyled
  return videoCode.failed() ? 'video-preparation-unavailable' : 'preparing'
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
