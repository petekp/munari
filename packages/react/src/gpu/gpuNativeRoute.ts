// Lazy WebGPU native pointer route manager — evaluates `@munari/core`'s
// `routeFor` / `pointerRouteHandoff` over WebGPU's zero-to-one projection
// and manages `NativePointerRig` lifting/parking for `pointerRoute="auto"`.
//
// Ownership: imported only behind `gpuPointerGate` -> `gpuEngine`, keeping
// `routeFor` and `createNativePointerRig` out of initial `/gpu` bundles.

import {
  captureEngine,
  createNativePointerRig,
  createSurfacePose,
  nativeRideStyle,
  pointerRouteDuties,
  pointerRouteHandoff,
  poseOnScreen,
  routeFor,
  surfacePose,
  rendererCoversHost,
  zIndexAbove,
  type NativePointerRig,
  type PointerRoute,
  type SurfacePose,
} from '@munari/core'
import { inHostSpace, markerSpace } from '../primitives/surface/surfaceHostSpace'
import { hostInternals, type GpuHost, type RegisteredSurface, type ViewportState } from './host'

interface NativeRouteSlot {
  route: PointerRoute
  rig: NativePointerRig | null
  hostEl: HTMLElement | null
  rootEl: HTMLElement | null
  marker: HTMLElement | null
  // Set when a lift finds the renderer canvas over the content; cleared when
  // the Surface returns to the page, which is when the stacking can change.
  covered: boolean
  readonly pose: SurfacePose
  readonly unitModel: Float32Array<ArrayBuffer>
}

export interface GpuNativeRouteDuties {
  readonly closeRelay: (surface: RegisteredSurface) => void
  readonly rearmRelay: (surface: RegisteredSurface) => void
  readonly bridgePage: (surface: RegisteredSurface) => void
}

interface NativeRouteStep {
  readonly isUnobstructed: (surface: RegisteredSurface) => boolean
  readonly invalidateHit: () => void
}

export interface GpuNativeRouteManager {
  readonly stepAll: (step: NativeRouteStep) => void
  readonly relays: (surface: RegisteredSurface) => boolean
  readonly relayCoveredPress: (target: EventTarget | null, surface: RegisteredSurface) => boolean
  readonly dispose: () => void
}

function buildUnitModel(worldMat: Float32Array<ArrayBuffer>, w: number, h: number, out: Float32Array<ArrayBuffer>): void {
  for (let i = 0; i < 4; i++) out[i] = (worldMat[i] ?? 0) * w
  for (let i = 4; i < 8; i++) out[i] = (worldMat[i] ?? 0) * h
  for (let i = 8; i < 16; i++) out[i] = worldMat[i] ?? 0
}

function measurePose(surface: RegisteredSurface, slot: NativeRouteSlot, viewport: ViewportState, view: Window | null) {
  const [w, h] = surface.size()
  buildUnitModel(surface.worldMat(), w, h, slot.unitModel)
  surfacePose({
    contentWidth: w,
    contentHeight: h,
    mirrorU: false,
    model: slot.unitModel,
    view: viewport.view,
    projection: viewport.proj,
    viewportLeft: viewport.left,
    viewportTop: viewport.top,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
  }, slot.pose)
  return {
    planar: slot.pose.planar && !surface.deformed(),
    facing: slot.pose.frontFacing,
    onScreen: view !== null && poseOnScreen(slot.pose, view.innerWidth, view.innerHeight),
  }
}

// The host is `position: fixed` inside whatever element docks it, and a
// transform or filter above the dock makes that element's block the one the
// host is fixed to. A marker fixed beside the host measures that block
// (surfaceHostSpace.ts), so the pose is written in its coordinates. The route
// docks the marker itself, so only pages that load this chunk pay for it.
const MARKER_STYLE = 'all:initial;position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;'

/** The block `hostEl` is fixed to, or null when it has collapsed and cannot place the host. */
function placeMarker(slot: NativeRouteSlot, hostEl: HTMLElement): DOMMatrix | null {
  const dock = hostEl.parentElement
  if (!dock) return null
  let marker = slot.marker
  if (!marker) {
    marker = hostEl.ownerDocument.createElement('div')
    marker.style.cssText = MARKER_STYLE
    slot.marker = marker
  }
  if (marker.parentElement !== dock) dock.insertBefore(marker, hostEl)
  return markerSpace(marker)
}

/**
 * `canvasGated`: the pointer gate keeps the canvas clear (`pointerMode="surfaces"`).
 * It never arms over a Surface on the native route, so lifted content takes
 * the pointer wherever it stacks.
 */
export function createGpuNativeRouteManager(
  gpuHost: GpuHost,
  canvas: HTMLCanvasElement,
  duties: GpuNativeRouteDuties,
  canvasGated: boolean,
): GpuNativeRouteManager {
  const slots = new Map<string, NativeRouteSlot>()

  const teardownSlot = (slot: NativeRouteSlot) => {
    slot.rig?.park()
    slot.rig = null
    slot.hostEl = null
    slot.rootEl = null
    slot.marker?.remove()
    slot.marker = null
    slot.route = 'page'
  }

  const parkForRelay = (slot: NativeRouteSlot | undefined) => {
    if (slot?.route !== 'native') return
    slot.rig?.park()
    slot.route = 'relay'
  }

  const ensureRig = (slot: NativeRouteSlot, hostEl: HTMLElement, rootEl: HTMLElement): NativePointerRig => {
    if (slot.rig && slot.hostEl === hostEl && slot.rootEl === rootEl) return slot.rig
    slot.rig?.park()
    slot.hostEl = hostEl
    slot.rootEl = rootEl
    slot.rig = createNativePointerRig(hostEl, rootEl, canvas)
    return slot.rig
  }

  const slotFor = (surface: RegisteredSurface): NativeRouteSlot => {
    const standing = slots.get(surface.id)
    if (standing) return standing
    const slot: NativeRouteSlot = {
      route: 'page',
      rig: null,
      hostEl: null,
      rootEl: null,
      marker: null,
      covered: false,
      pose: createSurfacePose(),
      unitModel: new Float32Array(16),
    }
    slots.set(surface.id, slot)
    return slot
  }

  /** Ride the frame's pose; true when this lift left the renderer canvas over the content. */
  const ride = (slot: NativeRouteSlot, surface: RegisteredSurface, hostEl: HTMLElement, rootEl: HTMLElement, space: DOMMatrix, lifting: boolean) => {
    const rig = ensureRig(slot, hostEl, rootEl)
    const pageEl = surface.pageEl()
    const z = Math.max(zIndexAbove(canvas), pageEl ? zIndexAbove(pageEl) : 1)
    rig.ride(nativeRideStyle(inHostSpace(space, slot.pose.matrix), z))
    if (lifting) slot.covered = !canvasGated && rendererCoversHost(hostEl, space, z, canvas)
    return lifting && slot.covered
  }

  /** The block the host is fixed to, measured only for a pose that could ride: the probe reads force layout. */
  const rideableSpace = (surface: RegisteredSurface, slot: NativeRouteSlot, hostEl: HTMLElement): DOMMatrix | null => {
    const pose = measurePose(surface, slot, gpuHost.viewport, canvas.ownerDocument.defaultView)
    return pose.planar && pose.facing && pose.onScreen ? placeMarker(slot, hostEl) : null
  }

  const stepSurface = (surface: RegisteredSurface, step: NativeRouteStep) => {
    const slot = slotFor(surface)

    const request = surface.pointerRoute()
    const hearing = surface.hears()
    const hostEl = surface.sourceHost()
    const rootEl = surface.element()
    const space = hearing && hostEl && rootEl && request === 'auto' ? rideableSpace(surface, slot, hostEl) : null
    const rideable = space !== null

    const next = routeFor({
      request,
      capable: captureEngine().native,
      hearing,
      exclusiveSource: surface.exclusive() && surface.pointerEvents() !== 'none',
      planar: rideable,
      facing: rideable,
      onScreen: rideable,
      unobstructed: rideable && !slot.covered && step.isUnobstructed(surface),
    })

    const handoff = pointerRouteHandoff(slot.route, next)
    if (handoff.closeRelay) duties.closeRelay(surface)
    if (handoff.park) slot.rig?.park()
    const covered = next === 'native' && hostEl && rootEl && space ? ride(slot, surface, hostEl, rootEl, space, handoff.lift) : false
    if (handoff.rearmRelay) duties.rearmRelay(surface)
    if (handoff.bridgePage) duties.bridgePage(surface)
    slot.route = next
    if (next === 'page') slot.covered = false
    if (handoff.moved) step.invalidateHit()
    if (covered) stepSurface(surface, step)
  }

  return {
    stepAll(step) {
      const internal = hostInternals.get(gpuHost)
      if (!internal) return
      for (const [id, slot] of slots) {
        if (!internal.surfaces.has(id)) {
          teardownSlot(slot)
          slots.delete(id)
        }
      }
      for (const surface of internal.surfaces.values()) stepSurface(surface, step)
    },
    relays(surface) {
      const slot = slots.get(surface.id)
      return slot ? pointerRouteDuties(slot.route).relays : true
    },
    relayCoveredPress(target, surface) {
      if (!(target instanceof Node)) return false
      const winner = slots.get(surface.id)
      for (const slot of slots.values()) {
        if (slot.route !== 'native' || !slot.hostEl?.contains(target)) continue
        if (slot === winner) return false
        parkForRelay(slot)
        parkForRelay(winner)
        return true
      }
      return false
    },
    dispose() {
      for (const slot of slots.values()) teardownSlot(slot)
      slots.clear()
    },
  }
}
