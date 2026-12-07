// Surface DOM hold — the ready engine warms a copy, moves the retained
// content only after presentation, and restores it on landing or loss.

import { crossingDraws, holdMotion, matchMotion, releaseMotion, type CrossingPhase, type DomTextureSource } from '@munari/core'
import { applyCopyScrolls, cloneVisualSnapshot, snapshotSubtreeKind } from '../primitives/domSnapshot'
import { moveRetained } from '../primitives/retainedMove'
import { updatePageVisibility, writeCaptureBodyColor } from './surfaceDom'
import { mirrorSelectionOnCopy } from './surfaceSelectionCopy'
import type { SurfaceGpuState, SurfaceHoldState } from './surfaceResources'

export interface PointerLifecycleBridge {
  readonly onEnterCapture: (liveNode: HTMLElement) => void
  readonly onLeaveCapture: (liveNode: HTMLElement, pageNode: HTMLElement, reparentToPage: () => void) => void
  readonly onClearCapture: (liveNode: HTMLElement) => void
}

let pointerBridge: PointerLifecycleBridge | null = null

export function registerPointerLifecycleBridge(bridge: PointerLifecycleBridge): void {
  pointerBridge = bridge
}

export function clearCapturePointerMirror(liveNode: HTMLElement | null): void {
  if (liveNode) pointerBridge?.onClearCapture(liveNode)
}

/** Sync a fresh visual clone into `captureRoot` while `liveNode` stays alive on the page during `'lifting'`. */
export function syncLiftingSnapshot(
  liveNode: HTMLElement | null,
  captureRoot: HTMLElement,
  state: SurfaceHoldState,
  source: DomTextureSource | null,
): void {
  if (!liveNode || !state.captureSnapshot) return
  installLiftingSnapshot(liveNode, captureRoot, state, source)
}

// The slot takes the content's measured size on every sync, not once at the
// lift: a form that grew from 111 to 111.5 px in the scene left a slot pinned
// at 111 px, and content below it moved half a pixel at landing (2026-12-05).
function pinPageSlot(slot: HTMLElement, [width, height]: readonly [number, number]): void {
  if (width > 0 && height > 0) {
    slot.style.width = `${width}px`
    slot.style.height = `${height}px`
  }
}

function releaseToPage(
  liveNode: HTMLElement,
  pageNode: HTMLElement,
  state: SurfaceHoldState,
  source: DomTextureSource | null,
): void {
  state.video?.enterPage()
  state.captureSnapshot?.remove()
  state.captureSnapshot = null
  if (liveNode.parentElement === pageNode) return
  if (pointerBridge) pointerBridge.onLeaveCapture(liveNode, pageNode, () => moveRetained(liveNode, pageNode))
  else moveRetained(liveNode, pageNode)
  releaseMotion(state.heldMotion)
  state.heldMotion = []
  source?.repaint({ immediate: true })
}

function enterCaptureDom(
  liveNode: HTMLElement,
  captureRoot: HTMLElement,
  pageHeld: boolean,
  state: SurfaceHoldState,
  source: DomTextureSource | null,
): void {
  // Keep `liveNode` on the page with a clone in `captureRoot` during `'lifting'`
  // (`pageHeld === true`) so interactive clicks, caret, and hover stay live until Stage-2.
  if (pageHeld) {
    if (!state.captureSnapshot) installLiftingSnapshot(liveNode, captureRoot, state, source)
    return
  }

  if (liveNode.parentElement === captureRoot) return
  state.video?.enterScene()
  state.captureSnapshot?.remove()
  state.captureSnapshot = null
  state.heldMotion = holdMotion(liveNode)
  pointerBridge?.onEnterCapture(liveNode)
  for (const child of [...captureRoot.children]) {
    if (child !== liveNode) child.remove()
  }
  moveRetained(liveNode, captureRoot)
  source?.repaint({ immediate: true })
}

function installLiftingSnapshot(
  liveNode: HTMLElement,
  captureRoot: HTMLElement,
  state: SurfaceHoldState,
  source: DomTextureSource | null,
): void {
  const kind = snapshotSubtreeKind(liveNode)
  if (kind !== 'plain' && (kind !== 'video' || !state.video)) return
  const snap = state.video ? state.video.copy(source) : cloneVisualSnapshot(liveNode)
  if (!snap) return
  captureRoot.replaceChildren(snap.node)
  applyCopyScrolls(snap.scrolls)
  matchMotion(liveNode, snap.node)
  if (!state.video) mirrorSelectionOnCopy(liveNode, snap.node, source?.host === source?.canvas)
  state.captureSnapshot = snap.node
  source?.repaint({ immediate: true })
}

export function reparentLiveDom(
  liveNode: HTMLElement | null,
  pageNode: HTMLElement | null,
  captureRoot: HTMLElement,
  exclusive: boolean,
  draws: { readonly page: boolean; readonly gl: boolean },
  pageHeld: boolean,
  state: SurfaceHoldState,
  source: DomTextureSource | null,
): void {
  if (!liveNode || !pageNode) return
  if (!exclusive) {
    if (liveNode.parentElement !== captureRoot) {
      moveRetained(liveNode, captureRoot)
      source?.repaint({ immediate: true })
    }
    return
  }
  if (!draws.gl) {
    releaseToPage(liveNode, pageNode, state, source)
    return
  }
  enterCaptureDom(liveNode, captureRoot, pageHeld, state, source)
}

export function syncMaterialBody<T>(
  state: SurfaceGpuState<T> | null, source: DomTextureSource | null, pageColor: string | null, onPage: boolean,
): void {
  if (!state || !source) return
  const shown = state.materialSlot?.shown
  const sceneColor = shown?.kind === 'finish' ? shown.material.bodyColor : null
  const color = onPage || !shown ? pageColor : sceneColor
  const read = !onPage && state.uploadedMaterial ? source.nextRead() : null
  if (writeCaptureBodyColor(source.element, color, onPage, source)) {
    state.bodyCapture = read === null ? null : { read }
  }
}

/** Keeps the page slot at the content's size while the content is in the capture root. */
export function syncSurfaceDomHold(params: {
  readonly phase: CrossingPhase
  readonly pageHeld: boolean
  readonly exclusive: boolean
  readonly explicitSize: readonly [number, number] | undefined
  readonly contentSize: readonly [number, number]
  readonly pageNode: HTMLElement | null
  readonly liveNode: HTMLElement | null
  readonly captureRoot: HTMLElement
  readonly state: SurfaceHoldState
  readonly source: DomTextureSource | null
}): void {
  const draws = crossingDraws(params.phase)
  const hidePage = Boolean(params.exclusive && !params.pageHeld)
  const autoSizedSlot = params.explicitSize ? null : params.pageNode
  if (hidePage && autoSizedSlot) pinPageSlot(autoSizedSlot, params.contentSize)
  if (!hidePage) updatePageVisibility(params.pageNode, false)
  reparentLiveDom(
    params.liveNode, params.pageNode, params.captureRoot, params.exclusive,
    draws, params.pageHeld, params.state, params.source,
  )
  // Hide & inert pageNode AFTER seeding `:hover`/`:active` and moving `liveNode` out.
  if (hidePage) {
    updatePageVisibility(params.pageNode, true)
  } else if (autoSizedSlot) {
    // The returned content must size the slot before an ancestor can anchor scrolling to it.
    autoSizedSlot.style.width = ''
    autoSizedSlot.style.height = ''
  }
}
