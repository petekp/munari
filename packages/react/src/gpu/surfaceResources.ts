// WebGPU Surface DOM hold & resource helpers — pointer lifecycle bridge,
// direct DOM slot layout pinning, page-resident lifting snapshots, live DOM
// reparenting, demand work-claim checks, and end-of-frame deferred disposal
// (`decisions.md #27, #29`).
//
// Ownership: `Surface.tsx` delegates non-engine DOM/hold state and slot
// disposal here so GPU tick/crossing orchestration stays behind `gpuEngine`.

import {
  EMPTY_CHROME,
  crossingDraws,
  holdMotion,
  matchMotion,
  releaseMotion,
  type CrossingPhase,
  type CrossingState,
  type DomTextureSource,
  type SurfaceChrome,
} from '@munari/core'
import { applyCopyScrolls, cloneVisualSnapshot, hasUncloneableSubtree } from '../primitives/domSnapshot'
import { moveRetained } from '../primitives/retainedMove'
import type { ActiveMaterialSlot } from './gpuEngine'
import type { HostInternal } from './host'
import { updatePageVisibility, writeCaptureBodyColor } from './surfaceDom'
import type { GpuSurfaceShadowHandle } from './surfaceShadow'
import type { GeoMeta, ManifestDriverCache } from './surfaceTick'
import type { GpuGeometry, GpuMaterial, GpuSurfaceTexture } from './webgpu'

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

export interface SurfaceGpuState<TUniforms> {
  tex: GpuSurfaceTexture | null
  geo: GpuGeometry | null
  geoMeta: GeoMeta | null
  mat: GpuMaterial | null
  activeMat: ActiveMaterialSlot | null
  shadow: GpuSurfaceShadowHandle | null
  manifestCache: ManifestDriverCache<TUniforms> | null
  readonly upload: { lastPaint: number; extraUploads: number; chrome: SurfaceChrome }
}

export interface SurfaceHoldState {
  placeholder: HTMLElement | null
  captureSnapshot: HTMLElement | null
  heldMotion: Animation[]
}

export function createSurfaceHoldState(): SurfaceHoldState {
  return { placeholder: null, captureSnapshot: null, heldMotion: [] }
}

export function createSurfaceGpuState<TUniforms>(): SurfaceGpuState<TUniforms> {
  return {
    tex: null,
    geo: null,
    geoMeta: null,
    mat: null,
    activeMat: null,
    shadow: null,
    manifestCache: null,
    upload: { lastPaint: -1, extraUploads: 0, chrome: EMPTY_CHROME },
  }
}

export function clearSurfaceGpuSlots<TUniforms>(state: SurfaceGpuState<TUniforms>, internal?: HostInternal): void {
  const { mat, geo, tex, shadow } = state
  state.mat = null
  state.activeMat = null
  state.geo = null
  state.geoMeta = null
  state.tex = null
  state.shadow = null
  state.upload.lastPaint = -1

  const runDispose = () => {
    shadow?.dispose()
    mat?.dispose()
    geo?.dispose()
    tex?.dispose()
  }
  if (internal) internal.deferDispose(runDispose)
  else runDispose()
}

function clonePlaceholder(liveRoot: HTMLElement, pageEl: HTMLElement): HTMLElement | null {
  const snap = cloneVisualSnapshot(liveRoot)
  if (!snap) return null
  snap.node.inert = true
  snap.node.setAttribute('aria-hidden', 'true')
  pageEl.append(snap.node)
  applyCopyScrolls(snap.scrolls)
  matchMotion(liveRoot, snap.node)
  return snap.node
}

/** Sync a fresh visual clone into `captureRoot` while `liveNode` stays alive on the page during `'lifting'`. */
export function syncLiftingSnapshot(
  liveNode: HTMLElement | null,
  captureRoot: HTMLElement,
  state: SurfaceHoldState,
  source: DomTextureSource | null,
): void {
  if (!liveNode || !state.captureSnapshot) return
  const snap = cloneVisualSnapshot(liveNode)
  if (!snap) return
  captureRoot.replaceChildren(snap.node)
  applyCopyScrolls(snap.scrolls)
  matchMotion(liveNode, snap.node)
  state.captureSnapshot = snap.node
  source?.repaint({ immediate: true })
}

/** Pins unsized exclusive page slots directly in DOM so hiding `pageNode` never causes a 1-frame height collapse. */
export function syncPinnedSlotLayout(
  pageNode: HTMLElement | null,
  pin: boolean,
  explicitSize: readonly [number, number] | undefined,
  liveRoot: HTMLElement | null,
): void {
  if (!pageNode) return
  if (pin && !explicitSize) {
    const r = (liveRoot ?? pageNode).getBoundingClientRect()
    if (r.width > 0 && r.height > 0) {
      pageNode.style.width = `${r.width}px`
      pageNode.style.height = `${r.height}px`
    }
  } else if (!pin && !explicitSize) {
    pageNode.style.width = ''
    pageNode.style.height = ''
  }
}

function releaseToPage(
  liveNode: HTMLElement,
  pageNode: HTMLElement,
  state: SurfaceHoldState,
  source: DomTextureSource | null,
): void {
  state.captureSnapshot?.remove()
  state.captureSnapshot = null
  state.placeholder?.remove()
  state.placeholder = null
  if (liveNode.parentElement === pageNode) return
  if (pointerBridge) pointerBridge.onLeaveCapture(liveNode, pageNode, () => moveRetained(liveNode, pageNode))
  else moveRetained(liveNode, pageNode)
  releaseMotion(state.heldMotion)
  state.heldMotion = []
  source?.repaint({ immediate: true })
}

function enterCaptureDom(
  liveNode: HTMLElement,
  pageNode: HTMLElement,
  captureRoot: HTMLElement,
  pageHeld: boolean,
  state: SurfaceHoldState,
  source: DomTextureSource | null,
): void {
  // Keep `liveNode` on the page with a clone in `captureRoot` during `'lifting'`
  // (`pageHeld === true`) so interactive clicks, caret, and hover stay live until Stage-2.
  if (pageHeld && !hasUncloneableSubtree(liveNode) && liveNode.parentElement === pageNode) {
    state.placeholder?.remove()
    state.placeholder = null
    if (!state.captureSnapshot) installLiftingSnapshot(liveNode, captureRoot, state, source)
    return
  }

  state.captureSnapshot?.remove()
  state.captureSnapshot = null
  if (!pageHeld && state.placeholder) {
    state.placeholder.remove()
    state.placeholder = null
  }
  if (liveNode.parentElement === captureRoot) return
  state.heldMotion = holdMotion(liveNode)
  if (pageHeld && !state.placeholder) state.placeholder = clonePlaceholder(liveNode, pageNode)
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
  const snap = cloneVisualSnapshot(liveNode)
  if (!snap) return
  captureRoot.replaceChildren(snap.node)
  applyCopyScrolls(snap.scrolls)
  matchMotion(liveNode, snap.node)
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
  enterCaptureDom(liveNode, pageNode, captureRoot, pageHeld, state, source)
}

/** Coordinates slot pinning, page/capture reparenting, visibility, and finish backdrop color in safe order. */
export function syncSurfaceDomHold(params: {
  readonly phase: CrossingPhase
  readonly pageHeld: boolean
  readonly exclusive: boolean
  readonly explicitSize: readonly [number, number] | undefined
  readonly pageNode: HTMLElement | null
  readonly liveNode: HTMLElement | null
  readonly captureRoot: HTMLElement
  readonly finishColor: string | null
  readonly state: SurfaceHoldState
  readonly source: DomTextureSource | null
}): void {
  const draws = crossingDraws(params.phase)
  const hidePage = Boolean(params.exclusive && !params.pageHeld)
  syncPinnedSlotLayout(params.pageNode, hidePage, params.explicitSize, params.liveNode)
  writeCaptureBodyColor(params.captureRoot, params.finishColor, params.exclusive && params.pageHeld, params.source)
  if (!hidePage) updatePageVisibility(params.pageNode, false)
  reparentLiveDom(
    params.liveNode, params.pageNode, params.captureRoot, params.exclusive,
    draws, params.pageHeld, params.state, params.source,
  )
  // Hide & inert pageNode AFTER seeding `:hover`/`:active` and moving `liveNode` out.
  if (hidePage) updatePageVisibility(params.pageNode, true)
}

/** Whether a WebGPU Surface still needs a demand-loop work claim on its host. */
export function needsSurfaceWorkClaim(
  crossing: CrossingState,
  extraUploads: number,
  mat: GpuMaterial | null,
  hasShadow = false,
  shadowReady = true,
): boolean {
  const drawsGl = crossingDraws(crossing.phase).gl
  const moving = crossing.phase === 'lifting' || crossing.phase === 'landing' || (crossing.phase === 'gl' && crossing.ramp < 1)
  const busy = drawsGl && Boolean(mat && (!mat.isReady() || mat.isPending?.()))
  const shadowPending = drawsGl && hasShadow && !shadowReady
  return moving || (drawsGl && extraUploads > 0) || busy || shadowPending
}
