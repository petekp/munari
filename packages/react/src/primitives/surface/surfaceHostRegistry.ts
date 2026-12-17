// The Canvas host registry — the document-scoped meeting point between a
// page tree and a scene tree.
//
// The law: registration is by NAME, never by React context. A page-side
// `<Surface.Mesh>` and a Canvas-side `<SceneSurface.HTML>` are declared in
// trees that cannot see each other — react-dom's portals do not cross the
// three.js reconciler, and the R3F scene is not an ancestor of the page —
// so the only thing both sides can hold is a string. Names, mounts, idle
// retirement and the duplicate-id fault follow `canvasHostRegistry.ts`,
// which the /gpu binding shares.
//
// Two directions cross here, and they are not symmetric. INWARD is a React
// element that must be rendered by the R3F reconciler (a page-declared
// scene presentation). OUTWARD is a DOM container that must be filled by a
// react-dom portal (a Canvas-declared source). Each side publishes to a
// store the other side subscribes to, so neither owns the other's commit.
//
// Work scheduling is reference-counted rather than boolean. A Canvas with
// `frameloop="demand"` is promoted while ANY registered Surface has work —
// a source painting, a handoff warming, a driver running — and returns to
// the caller's mode when the last claim is released. A boolean would let
// one Surface's release strand every other Surface's frames, which reads as
// a scene that freezes the moment a second panel settles.

import type { Camera, Object3D, RenderTarget } from 'three'
import { createCanvasHostRegistry, type CanvasHostMount } from './canvasHostRegistry'
import type { CanvasViewport } from './canvasViewport'
import type { MeshLanding } from './surfaceMeshLanding'
import type { SurfaceRefusalCode } from './surfaceStatus'
import type {
  RasterListener,
  SurfaceCanvasId,
  SurfaceHost,
  SurfacePageHold,
  SurfacePresenterEntry,
  SurfaceSourceEntry,
} from './surfaceHostTypes'
export type {
  SurfaceCanvasId,
  SurfaceHost,
  SurfaceHostRuntime,
  SurfacePresenterEntry,
  SurfaceSourceEntry,
} from './surfaceHostTypes'

// The empty tuples are shared so an empty host returns a stable array identity
// (`useSyncExternalStore` compares snapshots by reference).
const NO_SOURCES: readonly SurfaceSourceEntry[] = Object.freeze([])
const NO_PRESENTERS: readonly SurfacePresenterEntry[] = Object.freeze([])
const NO_OBJECTS: readonly Object3D[] = Object.freeze([])

function createHost(id: SurfaceCanvasId | undefined): SurfaceHost {
  const sourceMap = new Map<string, SurfaceSourceEntry>()
  const presenterMap = new Map<string, SurfacePresenterEntry>()
  const sourceListeners = new Set<() => void>()
  const presenterListeners = new Set<() => void>()
  const runtimeListeners = new Set<() => void>()
  const tickSet = new Set<(dtMs: number) => void>()
  const beforeDraw = new Set<(scene: Object3D, camera: Camera, target: RenderTarget | null) => void>()
  const rasterListeners = new Set<RasterListener>()
  let rasterSnapshot: readonly RasterListener[] = []
  const objectSet = new Set<Object3D>()
  let objectSnapshot: readonly Object3D[] = NO_OBJECTS
  const landingSet = new Set<MeshLanding>()
  let landingSnapshot: readonly MeshLanding[] = []
  const pageHoldSet = new Set<SurfacePageHold>()
  let pageHoldSnapshot: readonly SurfacePageHold[] = []
  let sourceSnapshot: readonly SurfaceSourceEntry[] = NO_SOURCES
  let presenterSnapshot: readonly SurfacePresenterEntry[] = NO_PRESENTERS
  // Snapshotted rather than iterated live: a tick may unregister itself (a
  // source disposing on its own error path), and mutating a Set mid-`for`
  // silently skips the next entry — which reads as one panel out of many
  // that simply stops capturing.
  let tickSnapshot: readonly ((dtMs: number) => void)[] = []
  let claims = 0
  let rendererLost = false
  let unavailableReason: SurfaceRefusalCode | null = null
  // Presenters that wrote color into a render target this frame. A
  // post-processed scene draws every Surface this way, so without a tail
  // nothing ever proves and the crossing hangs in 'lifting' forever.
  let deferred: { target: RenderTarget; close: () => void }[] = []

  const reclaim = () => surfaceCanvasHosts.retain(host)
  const retireIfIdle = () => surfaceCanvasHosts.retireWhenIdle(host)
  const idle = () =>
    claims === 0 && deferred.length === 0 &&
    sourceMap.size + presenterMap.size + sourceListeners.size + presenterListeners.size +
    runtimeListeners.size + tickSet.size + beforeDraw.size + rasterListeners.size + objectSet.size + landingSet.size + pageHoldSet.size === 0

  const host: SurfaceHost = {
    id,
    runtime: null,
    setRuntime(runtime) {
      if (host.runtime === runtime) return
      host.runtime = runtime
      for (const listener of runtimeListeners) listener()
    },
    subscribeRuntime(listener) {
      reclaim()
      runtimeListeners.add(listener)
      return () => {
        runtimeListeners.delete(listener)
        retireIfIdle()
      }
    },
    mounted: () => surfaceCanvasHosts.isMounted(host),
    available: () => surfaceCanvasHosts.isMounted(host) && host.runtime !== null && !rendererLost && unavailableReason === null,
    unavailableReason: () => unavailableReason,
    setUnavailableReason(reason) {
      if (unavailableReason === reason) return
      unavailableReason = reason
      host.notifyLifecycle()
    },
    setRendererLost(lost) {
      if (rendererLost === lost) return
      rendererLost = lost
      host.notifyLifecycle()
    },
    rendererLost: () => rendererLost,
    notifyLifecycle() { for (const listener of runtimeListeners) listener() },
    registerSource(entry) {
      reclaim()
      sourceMap.set(entry.key, entry)
      sourceSnapshot = Array.from(sourceMap.values())
      for (const listener of sourceListeners) listener()
      return () => {
        // Identity-checked so an old entry's release never deletes its replacement.
        if (sourceMap.get(entry.key) !== entry) return
        sourceMap.delete(entry.key)
        sourceSnapshot = sourceMap.size === 0 ? NO_SOURCES : Array.from(sourceMap.values())
        for (const listener of sourceListeners) listener()
        retireIfIdle()
      }
    },
    sources: () => sourceSnapshot,
    subscribeSources(listener) {
      reclaim()
      sourceListeners.add(listener)
      return () => {
        sourceListeners.delete(listener)
        retireIfIdle()
      }
    },
    registerPresenter(entry) {
      reclaim()
      presenterMap.set(entry.key, entry)
      presenterSnapshot = Array.from(presenterMap.values())
      for (const listener of presenterListeners) listener()
      return () => {
        if (presenterMap.get(entry.key) !== entry) return
        presenterMap.delete(entry.key)
        presenterSnapshot =
          presenterMap.size === 0 ? NO_PRESENTERS : Array.from(presenterMap.values())
        for (const listener of presenterListeners) listener()
        retireIfIdle()
      }
    },
    presenters: () => presenterSnapshot,
    subscribePresenters(listener) {
      reclaim()
      presenterListeners.add(listener)
      return () => {
        presenterListeners.delete(listener)
        retireIfIdle()
      }
    },
    registerTick(tick) {
      reclaim()
      tickSet.add(tick)
      tickSnapshot = Array.from(tickSet)
      return () => {
        if (!tickSet.delete(tick)) return
        tickSnapshot = Array.from(tickSet)
        retireIfIdle()
      }
    },
    ticks: () => tickSnapshot,
    registerBeforeDraw(listener) {
      reclaim()
      beforeDraw.add(listener)
      return () => {
        beforeDraw.delete(listener)
        retireIfIdle()
      }
    },
    registerRaster(listener) {
      reclaim()
      rasterListeners.add(listener)
      rasterSnapshot = Array.from(rasterListeners)
      return () => {
        if (!rasterListeners.delete(listener)) return
        rasterSnapshot = Array.from(rasterListeners)
        retireIfIdle()
      }
    },
    hasRaster:()=>rasterListeners.size>0,
    prepareRaster(scene,camera,target){
      const releases:(()=>void)[]=[]
      try {for(const listener of rasterSnapshot){const release=listener(scene,camera,target);if(release)releases.push(release)}}
      catch(error){for(const release of releases.reverse())release();throw error}
      return()=>{for(const release of releases.reverse())release()}
    },
    hasBeforeDraw: () => beforeDraw.size > 0,
    beforeDraw(scene, camera, target = null) { for (const listener of [...beforeDraw]) listener(scene, camera, target) },
    registerObject(object) {
      reclaim()
      objectSet.add(object)
      objectSnapshot = Array.from(objectSet)
      return () => {
        if (!objectSet.delete(object)) return
        objectSnapshot = objectSet.size === 0 ? NO_OBJECTS : Array.from(objectSet)
        retireIfIdle()
      }
    },
    objects: () => objectSnapshot,
    registerLanding(landing) {
      reclaim()
      landingSet.add(landing)
      landingSnapshot = Array.from(landingSet)
      return () => {
        if (!landingSet.delete(landing)) return
        landingSnapshot = Array.from(landingSet)
        retireIfIdle()
      }
    },
    landings: () => landingSnapshot,
    registerPageHold(hold) {
      reclaim()
      pageHoldSet.add(hold)
      pageHoldSnapshot = Array.from(pageHoldSet)
      return () => {
        if (!pageHoldSet.delete(hold)) return
        pageHoldSnapshot = Array.from(pageHoldSet)
        retireIfIdle()
      }
    },
    pageHolds: () => pageHoldSnapshot,
    claimWork() {
      reclaim()
      claims += 1
      if (claims === 1) host.runtime?.setBusy(true)
      host.runtime?.invalidate()
      let live = true
      return () => {
        if (!live) return
        live = false
        claims -= 1
        if (claims === 0) {
          host.runtime?.setBusy(false)
          // One final frame so a demand Canvas clears the released object's last pixels.
          host.runtime?.invalidate()
          retireIfIdle()
        }
      }
    },
    workClaims: () => claims,
    invalidate() {
      host.runtime?.invalidate()
    },
    deferPresentation(target, close) {
      deferred.push({ target, close })
    },
    deferredPresentations: () => deferred.length,
    closeFrameTail(targets) {
      if (targets.length === 0 || deferred.length === 0) return
      // Drained before the closers run: a closer proving readiness can
      // settle a crossing, and anything that reaches back into the host
      // from there must not see this frame's list a second time.
      const included = new Set(targets)
      const closing = deferred.filter(entry => included.has(entry.target))
      deferred = deferred.filter(entry => !included.has(entry.target))
      for (const entry of closing) entry.close()
      retireIfIdle()
    },
    discardTargetPresentations(target) {
      deferred = deferred.filter(entry => entry.target !== target)
      retireIfIdle()
    },
    discardFrameTail() {
      if (deferred.length === 0) return
      deferred = []
      retireIfIdle()
    },
  }
  hostIdle.set(host, idle)
  return host
}

const hostIdle = new WeakMap<SurfaceHost, () => boolean>()

/** The table the three.js binding's page-side Surfaces and canvases meet through. */
export const surfaceCanvasHosts = /* @__PURE__ */ createCanvasHostRegistry<SurfaceHost>({
  create: createHost,
  idle: (host) => hostIdle.get(host)?.() ?? true,
  mountChanged(host, mounted) {
    // A canvas that leaves takes its renderer, so the runtime is not this host's anymore.
    if (!mounted) host.setRuntime(null)
    host.notifyLifecycle()
  },
})

/**
 * Mint the private host owned by one Canvas instance.
 *
 * This is deliberately different from `surfaceHost`, which is the pending
 * meeting point page-side declarations can reach before a Canvas mounts.
 * Two Canvas instances with one public id must never share this object:
 * the renderer runtime, frame tail, scheduler claims, and pointer objects
 * all belong to one physical canvas.
 */
export function createSurfaceHost(id?: SurfaceCanvasId): SurfaceHost {
  return createHost(id)
}

/** The host for `id`, created on first ask. Registration may precede the Canvas. */
export function surfaceHost(id?: SurfaceCanvasId): SurfaceHost {
  return surfaceCanvasHosts.pending(id)
}

export type SurfaceHostMount = CanvasHostMount<SurfaceHost>

/** Mark a host as backed by a live Canvas (`createCanvasHostRegistry` states the law). */
export function mountSurfaceHost(candidate: SurfaceHost): SurfaceHostMount {
  return surfaceCanvasHosts.mount(candidate)
}

export function mountedSurfaceHosts(): readonly SurfaceHost[] {
  return surfaceCanvasHosts.mounted()
}

/** The host a page-side declaration should register with; null is the ambiguity fault. */
export function resolveSurfaceHost(id?: SurfaceCanvasId): SurfaceHost | null {
  return surfaceCanvasHosts.resolve(id)
}

/**
 * The `canvasId` canvas's client rect as it stands now, its renderer's pixel
 * ratio and the calibrated distance for its camera. With no `canvasId`, the
 * only mounted canvas. Null while that canvas has no working renderer or no
 * area, when the name matches no mounted canvas or several, and for a camera
 * that is neither perspective nor orthographic. A pointer handler maps a
 * client point into the scene with `screenToPlane` and this viewport, which
 * holds for a camera at (0, 0, cameraZ) looking down −z.
 */
export function getCanvasViewport(canvasId?: SurfaceCanvasId): CanvasViewport | null {
  const host = surfaceCanvasHosts.live(canvasId)
  return host?.available() ? host.runtime?.viewport() ?? null : null
}

/** Test seam: forget every host. Never called by the library itself. */
export function resetSurfaceHosts(): void {
  surfaceCanvasHosts.reset()
}
