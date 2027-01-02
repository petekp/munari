// Surface DOM hold — where a /gpu Surface's retained content lives through
// a crossing, and when its declarative motion stands still.
//
// The law: the ready engine warms a copy, moves the retained content only
// after presentation, and restores it on landing or loss. Motion pauses on
// the page-to-lifting edge, before the copy is captured. Content that is not
// `live` stays paused until the page has it again; `live` content runs from
// the scene's first frame and lands rewound to the read time of the capture
// the scene last uploaded (decisions.md #66).
//
// Measured 2026-12-06 by gate:handoff-fidelity on fixture/gpu/motion, a bar
// sliding at 205 px/s: pausing only when the content moved into the capture
// root let the lift differ from the page by 240 to 2,688 px on both engines at
// DPR 1 and 2. Pausing at the lift, it differed by 0 px.
//
// While the hold hides an element, the copy that stands in for it is the one
// selection and find-in-page reach; otherwise the copy is inert
// (decisions.md #125). A copy that was never inert put a
// non-exclusive Selection scene's first paragraph into a select-all 2 times
// (gate:gpu-wave3, m2, 2026-12-15).
//
// The runtime decides the phase and supplies `live` and the upload's read
// time; this module owns where the content is and the animations it paused.

import { crossingDraws, HELD_HIT_ATTRIBUTE, holdMotion, pauseAnimations, releaseMotion, rewindMotion, runningAnimations, setSurfaceHeld, type CrossingPhase, type DomTextureSource } from '@munari/core'
import { buildVisualCopy, snapshotSubtreeKind } from '../primitives/domSnapshot'
import { applyMoveRetained, moveRetained, prepareMoveRetained, type PreparedMove } from '../primitives/retainedMove'
import { watchContentPress } from '../primitives/surface/surfaceContentPress'
import type { GpuHost } from './host'
import { syncScenePlacement } from './scenePlacement'
import { surfaceElementOf } from '../primitives/surface/surfaceElementParts'
import { HTML_BODY, writeBodyProperties, type SurfaceBody } from '../primitives/surface/surfaceBody'
import { mirrorSelectionOnCopy } from './surfaceSelectionCopy'
import { releaseHeldPage, restoreVideoStyle, setHeldStandIn, type SurfaceGpuState, type SurfaceHoldState } from './surfaceResources'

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

/** How the content's motion relates to the captures the scene shows. */
export interface SurfaceMotionSource {
  /** The scene shows fresh captures of running content, so its motion runs while the scene holds it. */
  readonly live: boolean
  /**
   * Document-timeline time of the read behind the capture the scene last drew.
   * A tick can upload a newer capture and then land without drawing it.
   */
  readonly shownReadAt: number | null
}

function releaseToPage(
  liveNode: HTMLElement,
  pageNode: HTMLElement,
  state: SurfaceHoldState,
  source: DomTextureSource | null,
  motion: SurfaceMotionSource,
): void {
  state.video?.enterPage()
  state.captureSnapshot?.remove()
  state.captureSnapshot = null
  const returning = liveNode.parentElement !== pageNode
  if (returning) {
    if (motion.live && motion.shownReadAt !== null) rewindMotion(liveNode, motion.shownReadAt)
    if (pointerBridge) pointerBridge.onLeaveCapture(liveNode, pageNode, () => moveRetained(liveNode, pageNode))
    else moveRetained(liveNode, pageNode)
  }
  // A lift abandoned before the scene presented never moved the content, but
  // its lifting edge still paused it.
  releaseMotion(state.heldMotion)
  state.heldMotion = []
  if (returning) source?.repaint({ immediate: true })
}

export interface PreparedDomHold {
  readonly running: readonly Animation[] | null
  readonly move: PreparedMove | null | undefined
}

function enterCaptureDom(
  liveNode: HTMLElement,
  captureRoot: HTMLElement,
  pageHeld: boolean,
  state: SurfaceHoldState,
  source: DomTextureSource | null,
  motion: SurfaceMotionSource,
  prepared?: PreparedDomHold | null,
): void {
  // Keep `liveNode` on the page with a clone in `captureRoot` during `'lifting'`
  // (`pageHeld === true`) so interactive clicks, caret, and hover stay live until Stage-2.
  if (pageHeld) {
    if (!state.captureSnapshot) {
      state.heldMotion.push(...(prepared?.running ? pauseAnimations(prepared.running) : holdMotion(liveNode)))
      if (!state.directMedia) installLiftingSnapshot(liveNode, captureRoot, state, source)
    }
    return
  }

  if (liveNode.parentElement === captureRoot) return
  state.video?.enterScene()
  state.captureSnapshot?.remove()
  state.captureSnapshot = null
  state.heldMotion.push(...(prepared?.running ? pauseAnimations(prepared.running) : holdMotion(liveNode)))
  pointerBridge?.onEnterCapture(liveNode)
  for (const child of [...captureRoot.children]) {
    if (child !== liveNode) child.remove()
  }
  if (prepared && prepared.move !== undefined) applyMoveRetained(liveNode, captureRoot, prepared.move)
  else moveRetained(liveNode, captureRoot)
  if (motion.live) {
    releaseMotion(state.heldMotion)
    state.heldMotion = []
  }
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
  // While the rules' code loads, the copy on show is right and a new one would not be.
  if (state.names?.update() && state.captureSnapshot) return
  const copy = state.video ? state.video.copy(source) : buildVisualCopy(liveNode)
  if (!copy || copy.refused !== undefined) return
  const installed = copy.installIn(captureRoot)
  if (!state.video && source?.drawsBrowserPaint) mirrorSelectionOnCopy(liveNode, installed)
  state.captureSnapshot = installed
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
  motion: SurfaceMotionSource,
  prepared?: PreparedDomHold | null,
): void {
  if (!liveNode || !pageNode) return
  if (!exclusive) {
    if (liveNode.parentElement !== captureRoot) {
      if (!liveNode.isConnected || !pageNode.isConnected || !captureRoot.isConnected) return
      if (prepared && prepared.move !== undefined) applyMoveRetained(liveNode, captureRoot, prepared.move)
      else moveRetained(liveNode, captureRoot)
      source?.repaint({ immediate: true })
    }
    return
  }
  if (!draws.gl) {
    releaseToPage(liveNode, pageNode, state, source, motion)
    return
  }
  if (!liveNode.isConnected || !pageNode.isConnected || !captureRoot.isConnected) return
  enterCaptureDom(liveNode, captureRoot, pageHeld, state, source, motion, prepared)
}

/** Writes the body the capture root's next paint shows; true when it changed. */
export function syncMaterialBody<T>(
  state: SurfaceGpuState<T> | null, source: DomTextureSource | null, pageBody: SurfaceBody, onPage: boolean,
): boolean {
  if (!state || !source) return false
  const shown = state.materialSlot?.shown
  const sceneBody = shown?.kind === 'finish' ? shown.material.body : HTML_BODY
  const body = onPage || !shown ? pageBody : sceneBody
  const read = !onPage && state.uploadedMaterial ? source.nextRead() : null
  if (!writeBodyProperties(source.element, body, onPage)) return false
  source.repaint({ immediate: true })
  state.bodyCapture = read === null ? null : { read }
  return true
}

function watchScenePress(state: SurfaceHoldState, root: HTMLElement | null): void {
  if (state.contentPress?.root === root) return
  state.contentPress?.watch.stop()
  state.contentPress = root && { root, watch: watchContentPress(root) }
}

function applyHeldVideoStyle(holdNode: HTMLElement, liveNode: HTMLElement | null, state: SurfaceHoldState): void {
  releaseHeldPage(state, true)
  const prev = state.savedVideoStyle
  if (prev?.element === holdNode && prev.hitNode === liveNode) return
  restoreVideoStyle(state)
  state.savedVideoStyle = {
    element: holdNode,
    hitNode: liveNode,
    opacity: holdNode.style.opacity,
    pointerEvents: holdNode.style.pointerEvents,
    hadHeldAttr: holdNode.hasAttribute('data-munari-held'),
    hadHeldHitAttr: liveNode?.hasAttribute(HELD_HIT_ATTRIBUTE) ?? false,
  }
  holdNode.style.opacity = '0.0001'
  holdNode.style.pointerEvents = 'none'
  holdNode.setAttribute('data-munari-held', '')
  liveNode?.setAttribute(HELD_HIT_ATTRIBUTE, '')
}

function updateHeldSlot(
  holdNode: HTMLElement | null,
  autoSizedSlot: HTMLElement | null,
  state: SurfaceHoldState,
  hidePage: boolean,
  stopMotion: (() => () => void) | null,
): void {
  if (!hidePage || state.heldPage !== holdNode) releaseHeldPage(state)
  if (hidePage && holdNode) {
    setSurfaceHeld(holdNode, surfaceElementOf(holdNode), state, true, { stopMotion: stopMotion ?? undefined })
    state.heldPage = holdNode
  } else if (autoSizedSlot) {
    autoSizedSlot.style.width = ''
    autoSizedSlot.style.height = ''
  }
}

/** Holds or releases a direct-media `<video>` in place without reparenting, keeping it accessible and hit-testable. */
function syncDirectMediaVideoHold(
  directMedia: NonNullable<SurfaceHoldState['directMedia']>,
  params: {
    readonly host: GpuHost
    readonly phase: CrossingPhase
    readonly pageHeld: boolean
    readonly resting: boolean
    readonly hidePage: boolean
    readonly exclusive: boolean
    readonly explicitSize: readonly [number, number] | undefined
    readonly contentSize: readonly [number, number]
    readonly pageNode: HTMLElement | null
    readonly holdNode: HTMLElement | null
    readonly liveNode: HTMLElement | null
    readonly placeNode: HTMLElement | null
    readonly state: SurfaceHoldState
    readonly source: DomTextureSource | null
    readonly stopMotion: (() => () => void) | null
    readonly rescale: () => void
  },
): void {
  const draws = crossingDraws(params.phase)
  const autoSizedSlot = params.explicitSize ? null : params.pageNode
  if (params.hidePage && autoSizedSlot) pinPageSlot(autoSizedSlot, params.contentSize)
  if (params.hidePage && params.holdNode) {
    applyHeldVideoStyle(params.holdNode, params.liveNode, params.state)
  } else {
    restoreVideoStyle(params.state)
    updateHeldSlot(params.holdNode, autoSizedSlot, params.state, params.hidePage, params.stopMotion)
  }
  directMedia.setInScene(!params.pageHeld && params.exclusive && draws.gl)
  setHeldStandIn(params.state, null)
  syncScenePlacement(params.state, params.host, params.placeNode, !params.pageHeld && !params.resting && params.source !== null, params.rescale)
}

/** Pre-reads animation and move-retention state before DOM writes in `syncSurfaceDomHold`. */
export function prepareSurfaceDomHold(params: SurfaceDomHoldParams): PreparedDomHold | null {
  const { liveNode, pageNode, captureRoot, exclusive, phase, pageHeld, state } = params
  if (!liveNode || !pageNode || state.directMedia?.kind === 'video') return null
  const draws = crossingDraws(phase)
  if (!exclusive) {
    if (liveNode.parentElement !== captureRoot) return { running: null, move: prepareMoveRetained(liveNode, captureRoot) }
    return null
  }
  if (!draws.gl) return null
  if (pageHeld) {
    if (!state.captureSnapshot) return { running: runningAnimations(liveNode), move: null }
    return null
  }
  if (liveNode.parentElement === captureRoot) return null
  return { running: runningAnimations(liveNode), move: prepareMoveRetained(liveNode, captureRoot) }
}

/** Keeps the page slot at the content's size while the content is in the capture root. */
export interface SurfaceDomHoldParams {
  readonly host: GpuHost
  readonly phase: CrossingPhase
  readonly pageHeld: boolean
  /** Whether it does no work past the residency band, so its slot is not watched. */
  readonly resting: boolean
  readonly exclusive: boolean
  readonly explicitSize: readonly [number, number] | undefined
  readonly contentSize: readonly [number, number]
  readonly pageNode: HTMLElement | null
  /** The page node the scene's draw replaces (`SurfaceRenderProps.holdEl`). */
  readonly holdNode: HTMLElement | null
  /** The copy of `holdNode` the scene draws, which stands in for it while held (SurfaceCopyState.standIn); null when the scene draws the content itself. */
  readonly standIn: HTMLElement | null
  /** The element whose box the scene placement follows (`RegisteredSurface.placeEl`). */
  readonly placeNode: HTMLElement | null
  readonly liveNode: HTMLElement | null
  readonly captureRoot: HTMLElement
  readonly state: SurfaceHoldState
  readonly source: DomTextureSource | null
  readonly motion: SurfaceMotionSource
  /** Stops the motion in `holdNode` for the hold (SurfaceCopyState.motionStop); null to leave it running. */
  readonly stopMotion: (() => () => void) | null
  /** Resolves the capture scale again after the slot's displayed size changed in the scene. */
  readonly rescale: () => void
}

function updateHeldStandIn(state: SurfaceHoldState, holdNode: HTMLElement | null, standIn: HTMLElement | null, hidePage: boolean): void {
  // Inside an inert ancestor, such as the page behind a modal dialog, the element was out of reach before the hold.
  const reachable = hidePage && holdNode !== null && !holdNode.parentElement?.closest('[inert]')
  setHeldStandIn(state, reachable ? standIn : null)
}

export function syncSurfaceDomHold(params: SurfaceDomHoldParams, prepared?: PreparedDomHold | null): void {
  const pre = prepared === undefined ? prepareSurfaceDomHold(params) : prepared
  const draws = crossingDraws(params.phase)
  const hidePage = Boolean(params.exclusive && !params.pageHeld)
  const autoSizedSlot = params.explicitSize ? null : params.pageNode
  const directMedia = params.state.directMedia
  if (directMedia?.kind === 'video') {
    syncDirectMediaVideoHold(directMedia, { ...params, hidePage })
    return
  }
  restoreVideoStyle(params.state)
  if (hidePage && autoSizedSlot) pinPageSlot(autoSizedSlot, params.contentSize)
  if (!hidePage || params.state.heldPage !== params.holdNode) releaseHeldPage(params.state)
  reparentLiveDom(
    params.liveNode, params.pageNode, params.captureRoot, params.exclusive,
    draws, params.pageHeld, params.state, params.source, params.motion, pre,
  )
  directMedia?.setInScene(!params.pageHeld && params.exclusive && draws.gl)
  watchScenePress(params.state, draws.gl && !params.pageHeld ? params.liveNode : null)
  // Hide & inert the held node AFTER seeding `:hover`/`:active` and moving `liveNode` out.
  updateHeldSlot(params.holdNode, autoSizedSlot, params.state, hidePage, params.stopMotion)
  updateHeldStandIn(params.state, params.holdNode, params.standIn, hidePage)
  syncScenePlacement(params.state, params.host, params.placeNode, !params.pageHeld && !params.resting && params.source !== null, params.rescale)
}
