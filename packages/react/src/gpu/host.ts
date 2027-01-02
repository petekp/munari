// Shared GpuHost coordinator — bridges DOM surface registrations with the
// demand/manual WebGPU canvas loop.
//
// Surfaces with the same canvasId share a scheduler. A work claim made
// during encoding uses the open frame (decisions.md #87, #127).
//
// Ownership: `SurfaceCanvas.tsx` drives ticks and renderer lifecycle on this
// host; `Surface.tsx` registers/unregisters surfaces; `gpuPointerGate.ts`
// handles lazy raycasting and DOM pointer routing.

import { createContext, use, useEffect, useMemo } from 'react'
import {
  ambiguousCanvasMessage,
  conflictingCanvasMessage,
  createCanvasHostRegistry,
  type CanvasHostMount,
} from '../primitives/surface/canvasHostRegistry'
import { mat4Identity, type Mat4 } from './math'
import type { GpuEngine } from './gpuEngine'
import type { ProximityTracker } from './proximity'
import { DEFAULT_OVERSCAN_PX, isElementNearViewport, resolveProximityMargins } from './overscan'
import type { GpuGeometry, GpuRenderer } from './webgpu'
import { DEFAULT_CANVAS_FOV } from '../primitives/surface/canvasViewport'
import { runCallback } from '../primitives/surface/runCallback'
import { usePageCanvasHost } from '../primitives/surface/usePageCanvasHost'
import type { SurfaceLighting } from '../primitives/surface/surfaceLight'
import type { RevealSection } from './surfaceRevealContext'
import type { FrameDrawItems } from './webgpuDraws'
import type { SurfaceCaptureStep } from './surfaceUpload'
import type { SurfaceFrameContext } from './surfaceDom'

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
  /** Where the camera stands from the canvas's centre, scene px, y up (`canvasCamera.ts`). */
  cameraX: number
  cameraY: number
  cameraZ: number
  proj: Mat4
  view: Mat4
  viewProj: Mat4
  invViewProj: Mat4
}

export interface SurfaceFrame {
  sample?: SurfaceFrameContext['sample']
  readonly dtMs: number
  readonly elapsedMs: number
  /** `performance.now()` when the frame began; waits that bound a latency are timed on it. */
  readonly nowMs: number
  /** Whether the app stepped this frame by hand (`frameloop="manual"`), so many can run inside one browser frame. */
  readonly stepped?: boolean
  readonly viewport: ViewportState
  readonly items: FrameDrawItems
  /** The Surfaces whose cards drew color in this submission, in the order they drew. */
  readonly surfaceDrawOrder: Set<string>
  /** The Surfaces whose own draw wrote color in this submission, filled as its receipts arrive. */
  readonly drewColor: Set<string>
  /** Whether the app's own `onFrame` ran. It may place things by where the page is scrolled to, which nothing here can see. */
  runsOnFrame: boolean
  showsCamera: boolean
  usesKeyLight: boolean
}

export interface ViewMapping {
  readonly clip: readonly [number, number, number, number]
  readonly uMin: number
  readonly uMax: number
  readonly vMin: number
  readonly vMax: number
  readonly size: readonly [number, number]
  readonly radii: [number, number, number, number]
  /** From local mesh uv to the retained element, also for a drag beyond the mesh. */
  readonly sourcePoint: (u: number, v: number) => { u: number; v: number } | null
}

export interface RegisteredSurface {
  /** The crop that drew the last frame. Absent on a Surface that draws its own content. */
  readonly viewMapping?: () => ViewMapping | null
  /** Stable for the life of the same visible destination and named range, even between paints. */
  readonly viewOwner?: () => object | null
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
  /** Whether it is awake past the residency band and draws nothing there. */
  readonly resting: () => boolean
  readonly size: () => readonly [number, number]
  readonly radii: () => [number, number, number, number]
  readonly geometry: () => GpuGeometry | null
  readonly worldMat: () => Mat4
  readonly invWorldMat: () => Mat4
  readonly onRendererLost: () => void
  /** Whether its own draw can show it in the scene: it draws in the scene and its crossing is away from the page. */
  readonly drawsInScene: () => boolean
  /** Whether another Surface's draw shows it, so `submitted` has samplers to check. */
  readonly hasSamplers: () => boolean
  /** Runs after each submission that `hasSamplers` asks for, once every receipt of the frame has arrived. */
  readonly submitted: (frame: SurfaceFrame) => void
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
  /** `mayStayAhead` lets the element be awake outside the residency band. */
  observeProximity(el: HTMLElement, onChange: (near: boolean) => void, mayStayAhead?: boolean): () => void
  /** Puts an element to sleep until it enters the residency band again, if it is past the band. */
  sleepFarAway(el: HTMLElement | null): void
  /**
   * `framePending` says whether a frame was asked for and is not drawn yet;
   * `drawBeforePaint` draws one before the browser next paints.
   */
  setScheduler(schedule: () => void, framePending?: () => boolean, drawBeforePaint?: () => void): () => void
  framePending(): boolean
  /**
   * Draws a frame before the browser next paints, for a page change made outside a frame. A canvas whose scheduler
   * cannot, because it steps by hand or has its frames in flight, draws at its next frame.
   */
  drawBeforePaint(): void
  /** The Surfaces the submitted frame shows: those that drew in it and those a draw in it sampled. */
  frameShows(ids: ReadonlySet<string>): void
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

/** Whether the canvas draws nothing now and has no frame to come. */
export function canvasRests(host: GpuHost): boolean {
  return host.workClaims() === 0 && hostInternals.get(host)?.framePending() !== true
}

/**
 * Frees what a Surface stopped using, after the frame that is drawing, if any.
 * An `onFrame` can resize or remove a Surface whose draws are already queued,
 * and WebGPU refuses all of a frame that draws a destroyed buffer.
 */
export function freeAfterFrame(host: GpuHost, unused: { dispose(): void } | null): void {
  if (!unused) return
  const internal = hostInternals.get(host)
  if (internal) internal.deferDispose(() => unused.dispose())
  else unused.dispose()
}

function createHost(id = ''): GpuHost {
  const surfaces = new Map<string, RegisteredSurface>()
  const readyListeners = new Set<() => void>()
  const statusListeners = new Set<() => void>()
  const postRenderQueue: (() => void)[] = []
  const disposeQueue: (() => void)[] = []
  // Keyed per watcher, not per element: two ElementSurfaces can watch one element.
  const proximityWatchers = new Map<object, { readonly el: HTMLElement; readonly cb: (near: boolean) => void; readonly mayStayAhead: boolean }>()
  const activeSubs = new Map<object, () => void>()
  let tracker: ProximityTracker | null = null
  let rendering = false
  let encoding = false
  let frameNowMs: number | null = null
  const frameStack: { encoding: boolean; frameNowMs: number | null; endGpu: (() => void) | null }[] = []
  let claims = 0
  let onInvalidate: (() => void) | null = null
  let pendingFrame: (() => boolean) | null = null
  let onDrawBeforePaint: (() => void) | null = null
  let shownByLastFrame: ReadonlySet<string> = new Set()

  const viewport: ViewportState = {
    left: 0,
    top: 0,
    width: 1,
    height: 1,
    shown: { left: 0, top: 0, right: 1, bottom: 1 },
    dpr: 1,
    fov: DEFAULT_CANVAS_FOV,
    cameraX: 0,
    cameraY: 0,
    cameraZ: 1000,
    proj: mat4Identity(),
    view: mat4Identity(),
    viewProj: mat4Identity(),
    invViewProj: mat4Identity(),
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
        // A Surface unmounts outside a frame and gives its page back at once, so a canvas
        // that still shows it must drop it before that same paint (decisions.md #126).
        if (shownByLastFrame.has(surface.id)) internal.drawBeforePaint()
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
  }

  const rebuildTracker = () => {
    for (const unsub of activeSubs.values()) unsub()
    activeSubs.clear()
    tracker?.dispose()
    tracker = internal.engine ? internal.engine.createProximityTracker(internal.overscan, host.invalidate) : null
    if (!tracker) return
    for (const [watcher, { el, cb, mayStayAhead }] of proximityWatchers) activeSubs.set(watcher, tracker.observe(el, cb, mayStayAhead))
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
    observeProximity(el, cb, mayStayAhead = false) {
      gpuCanvasHosts.retain(host)
      const watcher = {}
      proximityWatchers.set(watcher, { el, cb, mayStayAhead })
      if (tracker) {
        activeSubs.set(watcher, tracker.observe(el, cb, mayStayAhead))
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
    sleepFarAway(el) {
      if (el) tracker?.sleep(el)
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
    drawBeforePaint() {
      if (onDrawBeforePaint) onDrawBeforePaint()
      else host.invalidate()
    },
    frameShows(ids) {
      shownByLastFrame = ids
    },
    setEngine(engine) {
      internal.engine = engine
      rebuildTracker()
    },
    setManualStepper(fn) {
      internal.manualStepper = fn
    },
    frameClockMs: () => frameNowMs ?? performance.now(),
    beginRenderFrame(nowMs) {
      const device = host.renderer?.device
      const engine = internal.engine
      let endGpu: (() => void) | null = null
      if (device && engine) {
        engine.beginGpuFrame(device)
        endGpu = () => engine.endGpuFrame(device)
      }
      frameStack.push({ encoding: true, frameNowMs: nowMs, endGpu })
      rendering = true
      encoding = true
      frameNowMs = nowMs
    },
    frameSubmitted() {
      const top = frameStack.at(-1)
      if (top) top.encoding = false
      encoding = false
    },
    endRenderFrame() {
      const finished = frameStack.pop()
      const outer = frameStack.at(-1)
      rendering = frameStack.length > 0
      encoding = outer?.encoding ?? false
      frameNowMs = outer?.frameNowMs ?? null
      finished?.endGpu?.()
      if (!rendering) {
        while (disposeQueue.length > 0) runCallback(disposeQueue.shift())
        while (postRenderQueue.length > 0) runCallback(postRenderQueue.shift())
      }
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
