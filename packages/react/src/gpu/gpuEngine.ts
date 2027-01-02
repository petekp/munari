// Lazy WebGPU engine bundle — groups pipeline compilation, geometry buffers,
// material manifest drivers, pointer raycasting, and hover bridging behind a
// single `import('./gpuEngine')` split in `SurfaceCanvas`.
//
// The law: fallback/SSR and initial page-only renders never parse or execute
// WebGPU shader/raycast/pointer-forwarder code until `navigator.gpu` exists
// and a canvas initializes.
//
// Ownership: `@petepetrash/munari/gpu`.

import { cameraDistance, lazyModule } from '@munari/core'
import { layoutScale } from '../lib/layoutScale'
import { drawsInView, scrollCarries, scrolledOver, type Box } from '../primitives/surface/canvasScroll'
import type { SurfaceLighting } from '../primitives/surface/surfaceLight'
import { placeCamera } from './canvasCamera'
import { drawnPlacesMoved, recordDrawnPlaces } from './drawnPlaces'
import { scrollBand } from './scrollBand'
import { computeScrollWindow, type CanvasScrollState, type FrameShows } from './scrollWindow'
import { hostInternals, type GpuHost, type RegisteredSurface, type SurfaceFrame } from './host'
import { FRAME_KEY_BRIGHTNESS, panelOf, resolveFrameContext } from './gpuGeometry'
import { surfaceDrawOrderFor } from './gpuSurfaceHit'
import { previousMeshesFor } from './previousMesh'
import { recordPageHolds } from './surfaceLanding'
import { takeWaitingNormals } from './surfaceNormals'
import type { GpuRenderer } from './webgpu'

export { selectSurfaceMaterial } from './surfaceMaterialSlot'
export { beginGpuFrame, endGpuFrame } from './gpuRetire'
export { createProximityTracker } from './proximity'
export { endScenePlacement, followPlacement } from './scenePlacement'
export { directMediaCandidate, directMediaCode, exclusiveContentRefusal, observeExclusiveContent, requestGpuCrossing } from './surfaceContent'
export { createDirectMediaSlot } from './surfaceDirectMediaSlot'
export { clearCapturePointerMirror, registerPointerLifecycleBridge, syncLiftingSnapshot, syncMaterialBody, syncSurfaceDomHold } from './surfaceDomHold'
export { batchDomHolds, runSurfaceDomHold } from './domHoldBatch'
export { createFrameStepClock } from '@munari/core'
export { clearSurfaceGpuSlots, holdsPaintForChrome, needsSurfaceWorkClaim, observesKeyLight, releaseSurfaceMaterial, startSurfaceSlots, syncSurfaceEffects, syncSurfacePad, twinsUnready, updateSurfaceGeometry, updateSurfaceMaterial } from './surfaceSlots'

const panelCode = lazyModule(() => import('./framePanel'), 'the reflected panel code could not load, so finishes reflect the room without lighting.panel.')

// The floats in a frame's tail that its panel takes.
const FRAME_PANEL = 36
const FRAME_PANEL_END = 52

/** Settles once the code `lighting` needs has loaded or failed. A canvas draws its first frame after it, so no frame shows the room before its panel. */
export function lightingReady(lighting: SurfaceLighting): Promise<void> {
  return new Promise((ready) => {
    if (!panelOf(lighting) || panelCode(ready)) ready()
  })
}

/** Until the panel's code has loaded, the tail keeps the last frame's room. */
function writeFramePanel(tail: Float32Array<ArrayBuffer>, host: GpuHost): void {
  const panel = panelOf(host.lighting)
  if (panel) panelCode(host.invalidate)?.writePanel(tail, FRAME_PANEL, host.viewport, panel)
  else tail.fill(0, FRAME_PANEL, FRAME_PANEL_END)
}

export function invalidateForKeyLight(host: GpuHost): void {
  const internal = hostInternals.get(host)
  if (!internal) return
  for (const surface of internal.surfaces.values()) {
    if (surface.observesKeyLight()) {
      host.invalidate()
      return
    }
  }
}

// The canvas covers whole device pixels, so the compositor shows its store
// one texel per device pixel. A canvas as tall as a 461.7 px host held a
// 462-row store squeezed into 461.7 rows, which resampled every Surface in
// the scene: 16,874 pixels differed from the page at a handoff at device
// scale 2 (gate:handoff-fidelity, 2026-12-05). Rounding down keeps the
// canvas inside its host, which does not clip it.
function wholeDevicePixels(length: number, dpr: number): number {
  return Math.max(1, Math.floor(length * dpr)) / dpr
}

function setCanvasCssSize(canvasEl: HTMLCanvasElement, width: number, height: number): void {
  const cssWidth = `${width}px`
  const cssHeight = `${height}px`
  if (canvasEl.style.width !== cssWidth) canvasEl.style.width = cssWidth
  if (canvasEl.style.height !== cssHeight) canvasEl.style.height = cssHeight
}

/**
 * Whether a frame of a scroll may draw only a band. The band costs a frame after it, so it is only for a
 * canvas that every frame of the scroll redraws. A pinch zoom shows a part of the page that the band's
 * window box does not follow.
 */
function canDrawBand({ place, camera }: FrameShows): boolean {
  const isPinchZoomed = (window.visualViewport?.scale ?? 1) !== 1
  return (place || camera) && !isPinchZoomed
}

/**
 * Reads where the canvas stands, for a draw (`applyStyle`) or between draws. Between draws it says
 * whether the canvas needs one: `scrolled` is the scroll event's target, and is absent for a move no scroll reported.
 * `contentMoved` says that a card's page box moved against the canvas.
 */
export function syncScrollViewport(params: {
  readonly hostEl: HTMLElement
  readonly canvasEl: HTMLCanvasElement
  readonly host: GpuHost
  readonly renderer: GpuRenderer | null
  readonly overscan: number
  readonly fov: number
  readonly scroll: CanvasScrollState
  readonly applyStyle: boolean
  readonly scrolled?: EventTarget | null
  readonly contentMoved?: boolean
}): boolean {
  const { hostEl, canvasEl, host, renderer, overscan, fov, scroll, applyStyle, scrolled, contentMoved } = params
  const { viewport } = host
  const wrapperRect = hostEl.getBoundingClientRect()
  const previousBounds = scroll.lastObservedBounds ?? wrapperRect
  const carried = scrollCarries(scrolled, canvasEl)
  // A draw can see a scroll offset before the browser delivers its scroll event.
  if ((!applyStyle && carried) || !scroll.lastObservedBounds) scroll.lastObservedBounds = wrapperRect
  const next = computeScrollWindow(wrapperRect, window.innerWidth, window.innerHeight, overscan, scroll.appliedWindow)
  const win = applyStyle ? next.state : scroll.appliedWindow ?? next.state
  // An ancestor's `transform: scale()` scales the canvas inside the host as well
  // as the host, so the canvas's box is laid out in the host's own px. Sized
  // from the host's client rect, a canvas under `scale(0.75)` took the scale
  // twice and drew its Surfaces at 56 % of their page boxes, offset toward the
  // origin: a form whose page box began 60 device px from the left drew from 45
  // (scaledAncestorCheck, m2, 2026-12-12). Root counters the same scale with
  // `counterSurfaceCanvasScale`.
  const [scaleX, scaleY] = layoutScale(hostEl, wrapperRect)
  if (applyStyle && next.changed) {
    scroll.appliedWindow = next.state
    canvasEl.style.transform = next.state.active ? `translate3d(${next.state.x / scaleX}px, ${next.state.y / scaleY}px, 0)` : ''
    canvasEl.style.willChange = next.state.active ? 'transform' : ''
  }
  const dpr = window.devicePixelRatio || 1
  const width = wholeDevicePixels(win.width, dpr)
  const height = wholeDevicePixels(win.height, dpr)
  // The canvas's box and its store change only in the draw that fills them.
  // Resizing the store clears it: a scroll after a device-scale change resized
  // it from here and left the canvas blank until the next draw (m2, Chrome
  // 159, 2026-12-10).
  if (applyStyle) {
    setCanvasCssSize(canvasEl, width / scaleX, height / scaleY)
    renderer?.resize(width * dpr, height * dpr)
  }
  viewport.left = wrapperRect.left + hostEl.clientLeft * scaleX + win.x
  viewport.top = wrapperRect.top + hostEl.clientTop * scaleY + win.y
  viewport.width = width
  viewport.height = height
  const { shown } = viewport
  shown.left = Math.min(width, Math.max(0, -viewport.left))
  shown.top = Math.min(height, Math.max(0, -viewport.top))
  shown.right = Math.max(shown.left, Math.min(width, window.innerWidth - viewport.left))
  shown.bottom = Math.max(shown.top, Math.min(height, window.innerHeight - viewport.top))
  viewport.dpr = dpr
  viewport.fov = fov
  viewport.cameraZ = cameraDistance(height, fov)
  const cameraWaits = placeCamera(viewport, wrapperRect, scroll, applyStyle)
  if (applyStyle) {
    scroll.missed = false
    const draw = { at: performance.now(), left: wrapperRect.left, top: wrapperRect.top }
    scroll.band = win.active && canDrawBand(scroll.shows) ? scrollBand(scroll.lastDraw, draw, viewport) : null
    scroll.lastDraw = draw
  }
  if (applyStyle || next.changed) return next.changed
  const moved = wrapperRect.left !== previousBounds.left || wrapperRect.top !== previousBounds.top
  return drawsInView(scroll, wrapperRect, (canvasBox) => {
    if (contentMoved) return true
    const mayHaveMoved = scrolled ? carried || scrolledOver(scrolled, canvasBox) : moved
    return mayHaveMoved && (scroll.shows.place || cameraWaits || drawnPlacesMoved(host))
  })
}

// One Surface's failure stays its own. When an `onFrame` threw out of this
// loop, the Surfaces after it never ticked, the frame never rendered, and the
// loop never rescheduled, so their work claims held a loop that had stopped.
function isolated<T>(run: () => T): T | null {
  try {
    return run()
  } catch (error) {
    queueMicrotask(() => globalThis.reportError(error))
    return null
  }
}

// Every upload runs before any tick: the law is in surfaceUpload.ts.
export function tickSurfaces(frame: SurfaceFrame, surfaces: readonly RegisteredSurface[], pageRects?: readonly (DOMRect | null)[]): void {
  const captures = surfaces.map(surface => isolated(() => surface.upload(frame)))
  surfaces.forEach((surface, index) => isolated(() => surface.tick(frame, captures[index] ?? null, pageRects?.[index])))
  for (const fill of takeWaitingNormals()) isolated(fill)
}

/** Whether a Surface can take its page copy's place on this frame. It does so once its card has drawn color, so such a frame draws every card. */
function landsSurface(host: GpuHost, { items }: SurfaceFrame): boolean {
  const isRevealing = (hostInternals.get(host)?.reveals.size ?? 0) > 0
  return isRevealing || (items.landings?.some((landing) => landing.kind === 'drawn' && items[landing.card]?.colorWrite) ?? false)
}

export function drawSurfaceFrame(
  host: GpuHost, renderer: GpuRenderer, dtMs: number, nowMs: number, frameTail: Float32Array<ArrayBuffer>,
  canvasMoved = false, onSettled = () => {}, stepped = false, scrolledBand: Box | null = null,
): FrameShows {
  const internal = hostInternals.get(host)
  const drawOrder = surfaceDrawOrderFor(renderer)
  const previousMeshes = previousMeshesFor(renderer)
  const frame: SurfaceFrame = {
    dtMs, elapsedMs: host.elapsedMs, nowMs, stepped, viewport: host.viewport, items: [], surfaceDrawOrder: drawOrder.begin(), drewColor: new Set(), runsOnFrame: false, showsCamera: false, usesKeyLight: false,
  }
  if (internal) {
    const surfaces = [...internal.surfaces.values()]
    const rects = surfaces.map(surface => surface.placeEl()?.getBoundingClientRect() ?? null)
    const holds = [...internal.pageHolds].map(hold => ({ hold, rect: hold.pageEl()?.getBoundingClientRect() ?? null, section: hold.section() }))
    previousMeshes.beginDraw({ canvasMoved, viewport: frame.viewport, framePending: internal.framePending, onSettled }, surfaces)
    tickSurfaces(frame, surfaces, rects)
    // An `onFrame` can end the renderer, as a synchronous unmount of its
    // canvas does; the frame then has nowhere to go.
    if (host.renderer !== renderer) return { place: false, camera: false, partial: false }
    const holding = holds.filter(({ hold }) => hold.holding())
    recordPageHolds(frame.items, holding, frame.viewport)
    recordDrawnPlaces(host, [
      ...surfaces.map((surface, index) => ({ element: surface.placeEl, rect: rects[index] ?? null, rests: surface.resting() })),
      ...holding.map(({ hold, rect }) => ({ element: hold.pageEl, rect })),
    ])
    if (internal.reveals.size) {
      frame.items.sections ??= new Set()
      for (const section of internal.reveals) frame.items.sections.add(section)
    }
  }
  const band = landsSurface(host, frame) ? null : scrolledBand
  const uniforms = { ...resolveFrameContext(frame.viewport, host.lighting, frame.elapsedMs, dtMs, frameTail), band }
  writeFramePanel(uniforms.tail, host)
  renderer.render(frame.items, uniforms, () => internal?.frameSubmitted())
  drawOrder.commit()
  if (internal) {
    previousMeshes.endDraw(internal.surfaces, frame.surfaceDrawOrder)
    const shown = new Set<string>()
    for (const item of frame.items) if (item.owner !== undefined) shown.add(item.owner)
    for (const surface of internal.surfaces.values()) {
      if (!surface.hasSamplers()) continue
      shown.add(surface.id)
      isolated(() => surface.submitted(frame))
    }
    internal.frameShows(shown)
  }
  // A light stands at a place on the page, so what it lights changes as the canvas moves.
  const lightOnPage = uniforms.tail[FRAME_KEY_BRIGHTNESS] !== 0 || panelOf(host.lighting)?.at !== undefined
  return { place: frame.runsOnFrame || (frame.usesKeyLight && lightOnPage), camera: frame.showsCamera, partial: band !== null }
}
export { clearCaptureHover, enterCaptureHover, leaveCaptureToPage } from './captureHover'
export { installPointerGate } from './gpuPointerGate'
export { advanceAndTickSurface } from './surfaceTick'
export { uploadSurfaceCapture } from './surfaceUpload'
export { recordSampledDraw } from './surfacePassEvidence'
export {
  createFrameTail,
  createGpuRenderer,
  createGpuSurfaceTexture,
  createPlaneGeometry,
  deformGpuGeometry,
} from './webgpu'

export type GpuEngine = typeof import('./gpuEngine')
