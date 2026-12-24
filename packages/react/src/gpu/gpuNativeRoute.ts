// Lazy WebGPU native pointer route manager — evaluates `@munari/core`'s
// `routeFor` / `pointerRouteHandoff` over WebGPU's zero-to-one projection
// and manages `NativePointerRig` lifting/parking for `pointerRoute="auto"`.
//
// The law: each frame reads the page for every Surface before it writes any
// host. A write dirties style, so a read after it makes Chrome recalculate
// style at once. Until 23 Dec 2026 each Surface read and then wrote, and 12
// riding cards recalculated style 12 times a frame (probe:native-route-cost).
// Two writes change what a later Surface reads: a route change, whose events
// reach page code, and moving a host that contains the later one's. Such a
// Surface reads again. Surfaces step in document order, because React registers
// an inner Surface before the outer one, and its host would trail by a frame.
// Nothing read is kept for the next frame.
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
  /** The block the host is fixed to, read this frame; null when the Surface cannot ride. */
  space: DOMMatrix | null
  zIndex: number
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
  /** Relays a lifted Surface whose host the page covers at a client point; false when it already has the pointer. */
  readonly relayUnderPage: (surface: RegisteredSurface, x: number, y: number) => boolean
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

/** Puts a host before the hosts inside it, and a Surface without one last. */
function byDocumentOrder(a: RegisteredSurface, b: RegisteredSurface): number {
  const first = a.sourceHost()
  const second = b.sourceHost()
  if (!first || !second) return Number(!first) - Number(!second)
  if (first === second) return 0
  return first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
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
      space: null,
      zIndex: 1,
      pose: createSurfacePose(),
      unitModel: new Float32Array(16),
    }
    slots.set(surface.id, slot)
    return slot
  }

  // The host cannot leave the stacking context its slot makes, so a later
  // slot's content can take the pointer from a Surface drawn in front of it.
  // The canvas, when armed, takes the pointer from both. Page chrome above the
  // canvas keeps it, and so does a point the lifted host does not reach.
  const pageCoversHost = (hostEl: HTMLElement, x: number, y: number): boolean => {
    const standing = canvas.style.pointerEvents
    canvas.style.pointerEvents = 'auto'
    const [first, second, ...below] = canvas.ownerDocument.elementsFromPoint(x, y)
    canvas.style.pointerEvents = standing
    return first === canvas && second !== undefined && !hostEl.contains(second) && below.some((el) => hostEl.contains(el))
  }

  /** Ride the frame's pose; true when this lift left the renderer canvas over the content. */
  const ride = (slot: NativeRouteSlot, hostEl: HTMLElement, rootEl: HTMLElement, space: DOMMatrix, lifting: boolean) => {
    const rig = ensureRig(slot, hostEl, rootEl)
    rig.ride(nativeRideStyle(inHostSpace(space, slot.pose.matrix), slot.zIndex))
    if (lifting) slot.covered = !canvasGated && rendererCoversHost(hostEl, space, slot.zIndex, canvas)
    return lifting && slot.covered
  }

  /** Read the page only for a Surface that could ride: the reads force style and layout. */
  const readPlacement = (surface: RegisteredSurface, tallestZIndex: Map<Element, number>) => {
    const slot = slotFor(surface)
    slot.space = null
    const hostEl = surface.sourceHost()
    const mayRide = captureEngine().native && surface.pointerRoute() === 'auto' && surface.hears() &&
      surface.exclusive() && surface.pointerEvents() !== 'none'
    if (!mayRide || !hostEl || !surface.element()) return
    const pose = measurePose(surface, slot, gpuHost.viewport, canvas.ownerDocument.defaultView)
    if (!pose.planar || !pose.facing || !pose.onScreen) return
    slot.space = placeMarker(slot, hostEl)
    const pageEl = surface.pageEl()
    slot.zIndex = Math.max(zIndexAbove(canvas, tallestZIndex), pageEl ? zIndexAbove(pageEl, tallestZIndex) : 1)
  }

  const isInsideRidingHost = (surface: RegisteredSurface) => {
    const hostEl = surface.sourceHost()
    if (!hostEl) return false
    for (const outer of slots.values()) {
      if (outer.route === 'native' && outer.hostEl !== hostEl && outer.hostEl?.contains(hostEl)) return true
    }
    return false
  }

  /** Returns whether the Surface changed route. */
  const stepSurface = (surface: RegisteredSurface, step: NativeRouteStep): boolean => {
    const slot = slotFor(surface)

    const hostEl = surface.sourceHost()
    const rootEl = surface.element()
    const { space } = slot
    const rideable = space !== null

    const next = routeFor({
      request: surface.pointerRoute(),
      capable: captureEngine().native,
      hearing: surface.hears(),
      exclusiveSource: surface.exclusive() && surface.pointerEvents() !== 'none',
      planar: rideable,
      facing: rideable,
      onScreen: rideable,
      unobstructed: rideable && !slot.covered && step.isUnobstructed(surface),
    })

    const handoff = pointerRouteHandoff(slot.route, next)
    if (handoff.closeRelay) duties.closeRelay(surface)
    if (handoff.park) slot.rig?.park()
    const covered = next === 'native' && hostEl && rootEl && space ? ride(slot, hostEl, rootEl, space, handoff.lift) : false
    if (handoff.rearmRelay) duties.rearmRelay(surface)
    if (handoff.bridgePage) duties.bridgePage(surface)
    slot.route = next
    if (next === 'page') slot.covered = false
    if (handoff.moved) step.invalidateHit()
    if (covered) stepSurface(surface, step)
    return handoff.moved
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
      const tallestZIndex = new Map<Element, number>()
      for (const surface of internal.surfaces.values()) readPlacement(surface, tallestZIndex)
      let routeChanged = false
      for (const surface of [...internal.surfaces.values()].sort(byDocumentOrder)) {
        const pageMovedSinceRead = routeChanged || isInsideRidingHost(surface)
        if (pageMovedSinceRead) readPlacement(surface, new Map())
        if (stepSurface(surface, step)) routeChanged = true
      }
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
    relayUnderPage(surface, x, y) {
      const slot = slots.get(surface.id)
      if (slot?.route !== 'native' || !slot.hostEl || !pageCoversHost(slot.hostEl, x, y)) return false
      parkForRelay(slot)
      return true
    },
    dispose() {
      for (const slot of slots.values()) teardownSlot(slot)
      slots.clear()
    },
  }
}
