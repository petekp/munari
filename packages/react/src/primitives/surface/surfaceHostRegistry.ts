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
} from './surfaceHostTypes'

// The empty tuples are shared so an empty host returns a stable array identity
// (`useSyncExternalStore` compares snapshots by reference).
const NO_SOURCES: readonly SurfaceSourceEntry[] = Object.freeze([])
const NO_PRESENTERS: readonly SurfacePresenterEntry[] = Object.freeze([])

function createHost(id: SurfaceCanvasId | undefined): SurfaceHost {
  const runtimeListeners = new Set<() => void>()
  let claims = 0
  let rendererLost = false
  let unavailableReason: SurfaceRefusalCode | null = null
  // Presenters that wrote color into a render target this frame. A
  // post-processed scene draws every Surface this way, so without a tail
  // nothing ever proves and the crossing hangs in 'lifting' forever.
  let deferred: { target: RenderTarget; close: () => void }[] = []

  const reclaim = () => surfaceCanvasHosts.retain(host)
  const retireIfIdle = () => surfaceCanvasHosts.retireWhenIdle(host)

  const keyedRegistry = <E extends { readonly key: string }>(empty: readonly E[]) => {
    const entries = new Map<string, E>()
    const listeners = new Set<() => void>()
    let snapshot = empty
    const publish = () => {
      snapshot = entries.size === 0 ? empty : Array.from(entries.values())
      for (const listener of listeners) listener()
    }
    return {
      register(entry: E) {
        reclaim()
        entries.set(entry.key, entry)
        publish()
        return () => {
          // Identity-checked so an old entry's release never deletes its replacement.
          if (entries.get(entry.key) !== entry) return
          entries.delete(entry.key)
          publish()
          retireIfIdle()
        }
      },
      read: () => snapshot,
      subscribe(listener: () => void) {
        reclaim()
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
          retireIfIdle()
        }
      },
      size: () => entries.size + listeners.size,
    }
  }

  // Snapshotted rather than iterated live: a tick may unregister itself (a
  // source disposing on its own error path), and mutating a Set mid-`for`
  // silently skips the next entry — which reads as one panel out of many
  // that simply stops capturing.
  const snapshotSet = <T>() => {
    const members = new Set<T>()
    let snapshot: readonly T[] = []
    return {
      add(member: T) {
        reclaim()
        members.add(member)
        snapshot = Array.from(members)
        return () => {
          if (!members.delete(member)) return
          snapshot = Array.from(members)
          retireIfIdle()
        }
      },
      read: () => snapshot,
    }
  }

  const sources = keyedRegistry(NO_SOURCES)
  const presenters = keyedRegistry(NO_PRESENTERS)
  const ticks = snapshotSet<(dtMs: number) => void>()
  const beforeDraws = snapshotSet<(scene: Object3D, camera: Camera, target: RenderTarget | null) => void>()
  const rasters = snapshotSet<RasterListener>()
  const objects = snapshotSet<Object3D>()
  const landings = snapshotSet<MeshLanding>()
  const pageHolds = snapshotSet<SurfacePageHold>()
  const placed = snapshotSet<() => boolean>()

  const idle = () =>
    claims === 0 && deferred.length === 0 &&
    sources.size() + presenters.size() + runtimeListeners.size + ticks.read().length + beforeDraws.read().length +
    rasters.read().length + objects.read().length + landings.read().length + pageHolds.read().length + placed.read().length === 0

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
    registerSource: sources.register,
    sources: sources.read,
    subscribeSources: sources.subscribe,
    registerPresenter: presenters.register,
    presenters: presenters.read,
    subscribePresenters: presenters.subscribe,
    registerTick: ticks.add,
    ticks: ticks.read,
    registerBeforeDraw: beforeDraws.add,
    registerRaster: rasters.add,
    hasRaster: () => rasters.read().length > 0,
    prepareRaster(scene,camera,target){
      const releases:(()=>void)[]=[]
      try {for(const listener of rasters.read()){const release=listener(scene,camera,target);if(release)releases.push(release)}}
      catch(error){for(const release of releases.reverse())release();throw error}
      return()=>{for(const release of releases.reverse())release()}
    },
    hasBeforeDraw: () => beforeDraws.read().length > 0,
    beforeDraw(scene, camera, target = null) { for (const listener of beforeDraws.read()) listener(scene, camera, target) },
    registerObject: objects.add,
    objects: objects.read,
    registerLanding: landings.add,
    landings: landings.read,
    registerPageHold: pageHolds.add,
    pageHolds: pageHolds.read,
    registerPlaced: placed.add,
    placedMoved: () => placed.read().filter((moved) => moved()).length > 0,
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

/** The host a page-side declaration should register with; null is the ambiguity fault. */
export function resolveSurfaceHost(id?: SurfaceCanvasId): SurfaceHost | null {
  return surfaceCanvasHosts.resolve(id)
}

/**
 * The canvas's client rect now, its pixel ratio and its camera distance. Pass
 * it to `screenToPlane` to map a client point into the scene, with a camera at
 * (0, 0, cameraZ) looking down −z. With no `canvasId` it reads the only mounted
 * canvas. Null while the canvas has no renderer or no area, when no canvas or
 * several match, and for a camera that is neither perspective nor orthographic.
 */
export function getCanvasViewport(canvasId?: SurfaceCanvasId): CanvasViewport | null {
  const host = surfaceCanvasHosts.live(canvasId)
  return host?.available() ? host.runtime?.viewport() ?? null : null
}

/** Test seam: forget every host. Never called by the library itself. */
export function resetSurfaceHosts(): void {
  surfaceCanvasHosts.reset()
}
