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
  zIndexAbove,
  type NativePointerRig,
  type PointerRoute,
  type SurfacePose,
} from '@munari/core'
import { hostInternals, type GpuHost, type RegisteredSurface, type ViewportState } from './host'

interface NativeRouteSlot {
  route: PointerRoute
  rig: NativePointerRig | null
  hostEl: HTMLElement | null
  rootEl: HTMLElement | null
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

const unmeasuredPose = { planar: false, facing: false, onScreen: false }

export function createGpuNativeRouteManager(
  gpuHost: GpuHost,
  canvas: HTMLCanvasElement,
  duties: GpuNativeRouteDuties,
): GpuNativeRouteManager {
  const slots = new Map<string, NativeRouteSlot>()

  const teardownSlot = (slot: NativeRouteSlot) => {
    slot.rig?.park()
    slot.rig = null
    slot.hostEl = null
    slot.rootEl = null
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

  const stepSurface = (surface: RegisteredSurface, step: NativeRouteStep) => {
    let slot = slots.get(surface.id)
    if (!slot) {
      slot = {
        route: 'page',
        rig: null,
        hostEl: null,
        rootEl: null,
        pose: createSurfacePose(),
        unitModel: new Float32Array(16),
      }
      slots.set(surface.id, slot)
    }

    const request = surface.pointerRoute()
    const hearing = surface.hears()
    const hostEl = surface.sourceHost()
    const rootEl = surface.element()
    const canInspectPose = Boolean(hearing && hostEl && rootEl && request === 'auto')

    const { planar, facing, onScreen } = canInspectPose
      ? measurePose(surface, slot, gpuHost.viewport, canvas.ownerDocument.defaultView)
      : unmeasuredPose
    const unobstructed = planar && facing && onScreen && step.isUnobstructed(surface)

    const next = routeFor({
      request,
      capable: captureEngine().native,
      hearing,
      exclusiveSource: surface.exclusive() && surface.pointerEvents() !== 'none',
      planar,
      facing,
      onScreen,
      unobstructed,
    })

    const handoff = pointerRouteHandoff(slot.route, next)
    if (handoff.closeRelay) duties.closeRelay(surface)
    if (handoff.park) slot.rig?.park()
    if (next === 'native' && hostEl && rootEl) {
      const rig = ensureRig(slot, hostEl, rootEl)
      const pageEl = surface.pageEl()
      const z = Math.max(zIndexAbove(canvas), pageEl ? zIndexAbove(pageEl) : 1)
      rig.ride(nativeRideStyle(`matrix3d(${slot.pose.matrix.join(',')})`, z))
    }
    if (handoff.rearmRelay) duties.rearmRelay(surface)
    if (handoff.bridgePage) duties.bridgePage(surface)
    slot.route = next
    if (handoff.moved) step.invalidateHit()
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
