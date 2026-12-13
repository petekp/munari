// Shared GpuHost coordinator — bridges DOM surface registrations with the
// demand/manual WebGPU canvas loop.
//
// The law: one host tracks all surfaces registered to a `canvasId` and wakes
// the render loop only when animations, uploads, or lighting ask for work
// (decisions.md #33, #39).
//
// Ownership: `SurfaceCanvas.tsx` drives ticks and renderer lifecycle on this
// host; `Surface.tsx` registers/unregisters surfaces; `gpuPointerGate.ts`
// handles lazy raycasting and DOM pointer routing.

import type { SurfaceDepth } from './surfacePipelineDepth'
import { createContext, use, useEffect, useMemo } from 'react'
import {
  ambiguousCanvasMessage,
  conflictingCanvasMessage,
  createCanvasHostRegistry,
  type CanvasHostMount,
} from '../primitives/surface/canvasHostRegistry'
import type { Mat4 } from './math'
import type { GpuEngine } from './gpuEngine'
import type { ProximityTracker } from './proximity'
import { DEFAULT_OVERSCAN_PX, isElementNearViewport, resolveProximityMargins } from './overscan'
import type { GpuGeometry, GpuRenderer } from './webgpu'
import { measureCanvasViewport, type CanvasViewport } from '../primitives/surface/canvasViewport'
import { usePageCanvasHost } from '../primitives/surface/usePageCanvasHost'
import type { SurfaceLighting } from '../primitives/surface/surfaceLight'
import type { RevealSection } from './surfaceRevealContext'
import type { FrameDrawItems } from './webgpuDraws'
import type { SurfaceCaptureStep } from './surfaceUpload'

export interface ViewportState {
  left: number
  top: number
  width: number
  height: number
  /**
   * The part of the canvas inside the window, in canvas CSS pixels. The rest is the
   * overscan band, drawn ahead of a scroll where no one sees it (decisions.md #86).
   */
  shown: { left: number; top: number; right: number; bottom: number }
  dpr: number
  fov: number
  cameraZ: number
  proj: Mat4
  view: Mat4
  viewProj: Mat4
  invViewProj: Mat4
}

export interface SurfaceFrame {
  readonly dtMs: number
  readonly elapsedMs: number
  /** `performance.now()` when the frame began; waits that bound a latency are timed on it. */
  readonly nowMs: number
  readonly viewport: ViewportState
  readonly items: FrameDrawItems
  readonly surfaceDrawOrder: Map<string, SurfaceDepth | undefined>
  usesViewport: boolean
  usesKeyLight: boolean
}

export interface RegisteredSurface {
  readonly id: string
  readonly pointerEvents: () => 'geometry' | 'content' | 'none'
  readonly pointerRoute: () => 'relay' | 'auto'
  readonly exclusive: () => boolean
  readonly deformed: () => boolean
  readonly hears: () => boolean
  readonly observesKeyLight: () => boolean
  readonly element: () => HTMLElement | null
  readonly sourceHost: () => HTMLElement | null
  readonly captureRoot: () => HTMLElement
  readonly pageEl: () => HTMLElement | null
  /** The element whose client rect places the Surface: its page slot, or an ElementSurface's element. */
  readonly placeEl: () => HTMLElement | null
  readonly size: () => readonly [number, number]
  readonly radii: () => [number, number, number, number]
  readonly geometry: () => GpuGeometry | null
  readonly worldMat: () => Mat4
  readonly invWorldMat: () => Mat4
  readonly onRendererLost: () => void
  /** Uploads this frame's capture. Null: the Surface has no texture or material to draw with this frame. */
  readonly upload: (frame: SurfaceFrame) => SurfaceCaptureStep | null
  /** Steps the crossing, runs `onFrame` and emits the draw, from what `upload` returned this frame. */
  readonly tick: (frame: SurfaceFrame, capture: SurfaceCaptureStep | null, pageRect?: DOMRect | null) => void
}
export interface GpuHost {
  readonly id: string
  renderer: GpuRenderer | null
  canvas: HTMLCanvasElement | null
  lighting: SurfaceLighting
  readonly viewport: ViewportState
  renderCount: number
  elapsedMs: number
  registerSurface(surface: RegisteredSurface): () => void
  claimWork(): () => void
  workClaims(): number
  invalidate(): void
  onReady(listener: () => void): () => void
  getRenderCount(): number
}

export type GpuRendererFallback = 'adapter-unavailable' | 'renderer-unavailable' | 'software-rendering'
export type GpuRendererStatus = GpuRendererFallback | 'canvas-missing' | 'preparing' | 'ready'

export function rendererFallback(status: GpuRendererStatus): GpuRendererFallback | null {
  return status === 'canvas-missing' || status === 'preparing' || status === 'ready' ? null : status
}

/**
 * An exclusive Surface that shows its page copy and will lift, but draws nothing in the
 * scene yet, such as one whose video is still preparing. It counts in the landing law
 * so no Surface lands over its page copy (decisions.md #111).
 */
export interface PageHold {
  /** It holds its page box on this submission. Read after the Surfaces tick, which can hand the page back. */
  readonly holding: () => boolean
  readonly pageEl: () => HTMLElement | null
  /** Its reveal section while that section still decides when it shows. */
  readonly section: () => RevealSection | undefined
}

export interface HostInternal {
  readonly surfaces: Map<string, RegisteredSurface>
  readonly pageHolds: Set<PageHold>
  /** Released reveal sections, offered to every submission until one opens them (decisions.md #108). */
  readonly reveals: Set<RevealSection>
  readonly readyListeners: Set<() => void>
  engine: GpuEngine | null
  manualStepper: ((dtMs: number) => boolean) | null
  overscan: number
  rendererStatus: GpuRendererStatus
  setRendererStatus(status: GpuRendererStatus): void
  subscribeRendererStatus(listener: () => void): () => void
  setOverscan(overscan: number): void
  observeProximity(el: HTMLElement, onChange: (near: boolean) => void): () => void
  /**
   * `framePending` says whether a frame was asked for and is not drawn yet;
   * `drawBeforePaint` draws one before the browser next paints.
   */
  setScheduler(schedule: () => void, framePending?: () => boolean, drawBeforePaint?: () => void): () => void
  framePending(): boolean
  setEngine(engine: GpuEngine | null): void
  setManualStepper(fn: ((dtMs: number) => boolean) | null): void
  beginRenderFrame(nowMs: number): void
  /** The clock a work claim on this host is judged by: its drawing frame's, so it agrees with that frame's crossing step. */
  frameClockMs(): number
  /** The frame's draws are submitted to the GPU. */
  frameSubmitted(): void
  endRenderFrame(): void
  deferPostRender(fn: () => void): void
  deferDispose(fn: () => void): void
}

export const hostInternals = new WeakMap<GpuHost, HostInternal>()

function createIdentityMat4(): Mat4 {
  const m = new Float32Array(16)
  m[0] = 1
  m[5] = 1
  m[10] = 1
  m[15] = 1
  return m
}

function createHost(id = ''): GpuHost {
  const surfaces = new Map<string, RegisteredSurface>()
  const readyListeners = new Set<() => void>()
  const statusListeners = new Set<() => void>()
  const postRenderQueue: (() => void)[] = []
  const disposeQueue: (() => void)[] = []
  // Keyed per watcher, not per element: two ElementSurfaces can watch one element.
  const proximityWatchers = new Map<object, { readonly el: HTMLElement; readonly cb: (near: boolean) => void }>()
  const activeSubs = new Map<object, () => void>()
  let tracker: ProximityTracker | null = null
  let rendering = false
  let encoding = false
  let frameNowMs: number | null = null
  let claims = 0
  let onInvalidate: (() => void) | null = null
  let pendingFrame: (() => boolean) | null = null
  let onDrawBeforePaint: (() => void) | null = null

  const viewport: ViewportState = {
    left: 0,
    top: 0,
    width: 1,
    height: 1,
    shown: { left: 0, top: 0, right: 1, bottom: 1 },
    dpr: 1,
    fov: 42,
    cameraZ: 1000,
    proj: createIdentityMat4(),
    view: createIdentityMat4(),
    viewProj: createIdentityMat4(),
    invViewProj: createIdentityMat4(),
  }

  const host: GpuHost = {
    id,
    renderer: null,
    canvas: null,
    lighting: 'studio',
    viewport,
    renderCount: 0,
    elapsedMs: 0,
    registerSurface(surface) {
      gpuCanvasHosts.retain(host)
      surfaces.set(surface.id, surface)
      host.invalidate()
      return () => {
        surfaces.delete(surface.id)
        // A Surface unmounts outside a frame and gives its page back at once, so
        // the canvas must drop it before that same paint (decisions.md #126).
        if (onDrawBeforePaint) onDrawBeforePaint()
        else host.invalidate()
        gpuCanvasHosts.retireWhenIdle(host)
      }
    },
    // A claim taken or released before a frame submits asks for no frame: that
    // frame draws the state the change leaves, and SurfaceCanvas schedules the
    // next while any claim remains. Asking drew one more frame each time a paint
    // or a crossing settled (decisions.md #127).
    claimWork() {
      gpuCanvasHosts.retain(host)
      claims += 1
      if (!encoding) host.invalidate()
      let released = false
      return () => {
        if (released) return
        released = true
        claims = Math.max(0, claims - 1)
        if (!encoding) host.invalidate()
        gpuCanvasHosts.retireWhenIdle(host)
      }
    },
    workClaims: () => claims,
    invalidate() {
      onInvalidate?.()
    },
    onReady(listener) {
      gpuCanvasHosts.retain(host)
      readyListeners.add(listener)
      return () => {
        readyListeners.delete(listener)
        gpuCanvasHosts.retireWhenIdle(host)
      }
    },
    getRenderCount: () => host.renderCount,
  }

  const rebuildTracker = () => {
    for (const unsub of activeSubs.values()) unsub()
    activeSubs.clear()
    tracker?.dispose()
    tracker = internal.engine ? internal.engine.createProximityTracker(internal.overscan) : null
    if (!tracker) return
    for (const [watcher, { el, cb }] of proximityWatchers) activeSubs.set(watcher, tracker.observe(el, cb))
  }

  const internal: HostInternal = {
    surfaces,
    pageHolds: new Set(),
    reveals: new Set(),
    readyListeners,
    engine: null,
    manualStepper: null,
    overscan: DEFAULT_OVERSCAN_PX,
    rendererStatus: 'canvas-missing',
    setRendererStatus(next) {
      if (next === internal.rendererStatus) return
      internal.rendererStatus = next
      for (const listener of statusListeners) listener()
    },
    subscribeRendererStatus(listener) {
      gpuCanvasHosts.retain(host)
      statusListeners.add(listener)
      return () => {
        statusListeners.delete(listener)
        gpuCanvasHosts.retireWhenIdle(host)
      }
    },
    setOverscan(next) {
      if (next === internal.overscan) return
      internal.overscan = next
      rebuildTracker()
    },
    observeProximity(el, cb) {
      gpuCanvasHosts.retain(host)
      const watcher = {}
      proximityWatchers.set(watcher, { el, cb })
      if (tracker) {
        activeSubs.set(watcher, tracker.observe(el, cb))
      } else {
        const { enabled, wake } = resolveProximityMargins(internal.overscan)
        cb(!enabled || isElementNearViewport(el, wake))
      }
      return () => {
        proximityWatchers.delete(watcher)
        activeSubs.get(watcher)?.()
        activeSubs.delete(watcher)
        gpuCanvasHosts.retireWhenIdle(host)
      }
    },
    setScheduler(schedule, framePending, drawBeforePaint) {
      onInvalidate = schedule
      pendingFrame = framePending ?? null
      onDrawBeforePaint = drawBeforePaint ?? null
      return () => {
        if (onInvalidate !== schedule) return
        onInvalidate = null
        pendingFrame = null
        onDrawBeforePaint = null
      }
    },
    framePending: () => pendingFrame?.() ?? false,
    setEngine(engine) {
      internal.engine = engine
      rebuildTracker()
    },
    setManualStepper(fn) {
      internal.manualStepper = fn
    },
    frameClockMs: () => frameNowMs ?? performance.now(),
    beginRenderFrame(nowMs) {
      rendering = true
      encoding = true
      frameNowMs = nowMs
    },
    frameSubmitted() {
      encoding = false
    },
    endRenderFrame() {
      rendering = false
      encoding = false
      frameNowMs = null
      while (disposeQueue.length > 0) disposeQueue.shift()?.()
      while (postRenderQueue.length > 0) postRenderQueue.shift()?.()
    },
    deferPostRender(fn) {
      if (rendering) postRenderQueue.push(fn)
      else fn()
    },
    deferDispose(fn) {
      if (rendering) disposeQueue.push(fn)
      else fn()
    },
  }
  hostInternals.set(host, internal)
  hostIdle.set(host, () =>
    claims === 0 && surfaces.size + internal.pageHolds.size + internal.reveals.size + readyListeners.size +
    statusListeners.size + proximityWatchers.size === 0)
  return host
}

const hostIdle = new WeakMap<GpuHost, () => boolean>()

/** The table /gpu's page-side Surfaces and canvases meet through. */
export const gpuCanvasHosts = /* @__PURE__ */ createCanvasHostRegistry<GpuHost>({
  create: createHost,
  idle: (host) => hostIdle.get(host)?.() ?? true,
})

/** Mint the private host owned by one `SurfaceCanvas` instance; `mountGpuHost` decides whether it adopts the pending one. */
export function createGpuHost(id = ''): GpuHost {
  return createHost(id)
}

/** The pending host for `id`, created on first ask: what a Surface declared before its canvas registers with. */
export function getOrCreateGpuHost(id = ''): GpuHost {
  return gpuCanvasHosts.pending(id)
}

export function mountGpuHost(candidate: GpuHost): CanvasHostMount<GpuHost> {
  return gpuCanvasHosts.mount(candidate)
}

export interface GpuHostStats {
  readonly renderCount: number
  readonly workClaims: number
  readonly elapsedMs: number
  /**
   * A frame was asked for and is not drawn yet. It can wait for the GPU to
   * finish earlier frames (decisions.md #116), so a canvas with no work
   * claims and an unchanged render count is idle only when this is false.
   */
  readonly framePending: boolean
}

export interface GpuStepResult {
  readonly stepped: boolean
  readonly renderCount: number
  readonly elapsedMs: number
  readonly workClaims: number
}

export interface GpuSettleResult {
  readonly steps: number
  readonly settled: boolean
  readonly renderCount: number
  readonly elapsedMs: number
  readonly workClaims: number
}

/** Frame and work counters for a mounted `@petepetrash/munari/gpu` host. */
export function getGpuHostStats(canvasId = ''): GpuHostStats {
  const host = gpuCanvasHosts.named(canvasId)
  return {
    renderCount: host?.renderCount ?? 0,
    workClaims: host?.workClaims() ?? 0,
    elapsedMs: host?.elapsedMs ?? 0,
    framePending: host ? (hostInternals.get(host)?.framePending() ?? false) : false,
  }
}

/**
 * The `canvasId` canvas's client rect as it stands now, its device pixel
 * ratio and its camera distance. With no `canvasId`, the only mounted canvas.
 * Null while that canvas has no renderer or no area, or when the name matches
 * no mounted canvas or several. A pointer
 * handler maps a client point into that canvas's scene with `screenToPlane`
 * and this viewport, as `onFrame` does with `ctx.viewport`. The rect is read
 * from the canvas element, which the scroll window translates, so a canvas
 * that moved since its last draw is read where it stands.
 */
export function getCanvasViewport(canvasId = ''): CanvasViewport | null {
  const host = gpuCanvasHosts.live(canvasId)
  if (!host?.renderer || !host.canvas) return null
  return measureCanvasViewport(host.canvas, host.viewport.fov, host.viewport.dpr)
}

/** Triggers a test device loss on a mounted `canvasId` host; returns false if none is active. */
export function simulateGpuDeviceLoss(canvasId = ''): boolean {
  const renderer = gpuCanvasHosts.named(canvasId)?.renderer
  if (!renderer) return false
  renderer.simulateDeviceLoss()
  return true
}

/** Schedules a render frame for an idle `demand` host (e.g. when external state wakes `onFrame`). */
export function requestGpuFrame(canvasId = ''): void {
  gpuCanvasHosts.named(canvasId)?.invalidate()
}

function finiteNonNegative(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, value) : fallback
}

function finiteMaxSteps(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 240
}

function buildSettleResult(steps: number, settled: boolean, host?: GpuHost): GpuSettleResult {
  return {
    steps,
    settled,
    renderCount: host?.renderCount ?? 0,
    elapsedMs: host?.elapsedMs ?? 0,
    workClaims: host?.workClaims() ?? 0,
  }
}

/** Advances a `frameloop="manual"` host synchronously by `dtMs` milliseconds. */
export function stepGpuFrame(canvasId = '', dtMs = 1000 / 60): GpuStepResult {
  const host = gpuCanvasHosts.named(canvasId)
  const internal = host ? hostInternals.get(host) : undefined
  const stepped = Boolean(internal?.manualStepper?.(finiteNonNegative(dtMs, 0)))
  return {
    stepped,
    renderCount: host?.renderCount ?? 0,
    elapsedMs: host?.elapsedMs ?? 0,
    workClaims: host?.workClaims() ?? 0,
  }
}

/** Repeatedly steps a `frameloop="manual"` host until all work claims settle or `maxSteps` is hit. */
export function settleGpuFrames(
  canvasId = '',
  options?: { readonly dtMs?: number; readonly maxSteps?: number },
): GpuSettleResult {
  const host = gpuCanvasHosts.named(canvasId)
  const stepper = host ? hostInternals.get(host)?.manualStepper : undefined
  if (!host || !stepper) return buildSettleResult(0, false, host)
  const dtMs = finiteNonNegative(options?.dtMs, 16)
  const maxSteps = finiteMaxSteps(options?.maxSteps)
  let steps = 0
  let lastOk = false
  do {
    lastOk = stepper(dtMs)
    if (!lastOk) break
    steps += 1
  } while (steps < maxSteps && host.workClaims() > 0)
  return buildSettleResult(steps, steps > 0 && lastOk && host.workClaims() === 0, host)
}

export const GpuHostContext = createContext<GpuHost | null>(null)

/**
 * The host a Surface registers with: its enclosing canvas, or else the canvas
 * its `canvasId` names (`usePageCanvasHost` states how it resolves). A
 * Surface whose canvas cannot be resolved reports why and stays
 * on the page through a host no canvas mounts.
 */
export function useSurfaceGpuHost(canvasId: string): GpuHost {
  const contextHost = use(GpuHostContext)
  const conflict = contextHost !== null && canvasId !== '' && canvasId !== contextHost.id
  const pageHost = usePageCanvasHost(gpuCanvasHosts, canvasId, contextHost === null)
  const resolved = conflict ? null : (contextHost ?? pageHost)
  const unresolved = resolved === null
  const detached = useMemo(() => (unresolved ? createHost(canvasId) : null), [unresolved, canvasId])
  useEffect(() => {
    if (!unresolved) return
    const message = conflict ? conflictingCanvasMessage(canvasId, contextHost?.id) : ambiguousCanvasMessage()
    console.error('[munari]', new Error(message))
  }, [unresolved, conflict, canvasId, contextHost])
  if (resolved) return resolved
  if (detached) return detached
  throw new Error('useSurfaceGpuHost: an unresolved canvas has no detached host')
}
