// Lazy WebGPU pointer gate — eye-ray projection, rounded-corner & content
// pointer masks, wheel forwarding, and hover bridging for Surface DOM copies.
//
// The law: only loads once WebGPU initialization begins (`import('./gpuEngine')`),
// keeping the `@munari/core` pointer forwarder out of initial SSR/fallback and
// eager surface bundles.
//
// Ownership: `@petepetrash/munari/gpu`.

import {
  bridgeHover,
  clearPointerState,
  deepestElementAt,
  forwardPointer,
  forwardWheel,
  hasMirroredHover,
  isRelayed,
  lastPointerPlace,
  pointerSampleOf,
  releasedSample,
  seedActiveFromPage,
  seedHoverFromPage,
  surfaceCursorAt,
  surfaceRadiusSd,
  trackDrag,
  trackFocusModality,
  trackPointerPlace,
  trackWheel,
  type ForwardPointerSample,
  type PointerPlace,
} from '@munari/core'
import type { SurfaceDepth } from './surfacePipelineDepth'
import { rayFromNdc, raycastIndexedMesh, transformPoint, type Mat4, type Ray, type RayHit } from './math'
import { hostInternals, type GpuHost, type RegisteredSurface } from './host'
import { createGpuNativeRouteManager } from './gpuNativeRoute'
import type { GpuGeometry, GpuRenderer } from './gpuGeometry'

type SubmittedDraws = Map<string, SurfaceDepth | undefined>

interface SurfaceHitResult {
  readonly surface: RegisteredSurface
  readonly hit: RayHit
}

export interface GpuPointerGateHandle {
  readonly dispose: () => void
  readonly syncHover: () => void
}

interface SurfaceDrawOrder {
  readonly submitted: ReadonlyMap<string, SurfaceDepth | undefined> | null
  begin(): SubmittedDraws
  commit(): void
}

const rendererDrawOrders = new WeakMap<GpuRenderer, SurfaceDrawOrder>()

export function surfaceDrawOrderFor(renderer: GpuRenderer): SurfaceDrawOrder {
  const existing = rendererDrawOrders.get(renderer)
  if (existing) return existing
  let submitted: SubmittedDraws | null = null
  let pending = new Map<string, SurfaceDepth | undefined>()
  const order: SurfaceDrawOrder = {
    get submitted() { return submitted },
    begin() {
      pending.clear()
      return pending
    },
    commit() {
      const previous = submitted
      submitted = pending
      pending = previous ?? new Map()
    },
  }
  rendererDrawOrders.set(renderer, order)
  return order
}

function submittedSurfaceDrawOrder(renderer: GpuRenderer | null) {
  return renderer ? rendererDrawOrders.get(renderer)?.submitted : null
}

export function enterCaptureHover(liveNode: HTMLElement): void {
  seedHoverFromPage(liveNode)
  seedActiveFromPage(liveNode)
}

export function clearCaptureHover(liveNode: HTMLElement): void {
  clearPointerState(liveNode)
}

export function leaveCaptureToPage(
  liveNode: HTMLElement,
  pageNode: HTMLElement,
  reparentToPage: () => void,
): void {
  clearPointerState(liveNode)
  reparentToPage()
  const place = lastPointerPlace()
  if (place && place.sample.buttons === 0) bridgeHover(pageNode, place.x, place.y)
}

export function hitPassesSurfaceMask(surface: RegisteredSurface, hit: RayHit): boolean {
  if (hit.u < 0 || hit.u > 1 || hit.v < 0 || hit.v > 1) return false
  const radii = surface.radii()
  if (radii.some((v) => v > 0)) {
    const [w, h] = surface.size()
    if (surfaceRadiusSd(hit.u, hit.v, w, h, radii) > 0) return false
  }
  if (surface.pointerEvents() === 'content') {
    const el = surface.element()
    if (el) {
      const r = el.getBoundingClientRect()
      const dx = r.left + hit.u * r.width
      const dy = r.top + (1 - hit.v) * r.height
      const target = deepestElementAt(el, dx, dy)
      if (!target || getComputedStyle(target).pointerEvents === 'none') return false
    }
  }
  return true
}

function scenePointerRay(host: GpuHost, clientX: number, clientY: number) {
  const rect = host.canvas?.getBoundingClientRect()
  if (!rect || rect.width <= 0 || rect.height <= 0) return null
  if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
    return null
  }
  const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1
  const ndcY = -(((clientY - rect.top) / rect.height) * 2 - 1)
  return rayFromNdc({
    ndcX,
    ndcY,
    camPos: [0, 0, host.viewport.cameraZ],
    invViewProj: host.viewport.invViewProj,
  })
}

function rayDistanceToPlane(ray: Ray, model: Mat4, localZ: number): number | null {
  const xx = model[0] ?? 0, xy = model[1] ?? 0, xz = model[2] ?? 0
  const yx = model[4] ?? 0, yy = model[5] ?? 0, yz = model[6] ?? 0
  const normalX = xy * yz - xz * yy
  const normalY = xz * yx - xx * yz
  const normalZ = xx * yy - xy * yx
  const scale = Math.max(Math.abs(normalX), Math.abs(normalY), Math.abs(normalZ))
  if (scale === 0) return null
  const nx = normalX / scale, ny = normalY / scale, nz = normalZ / scale
  const alongRay = nx * ray.dir[0] + ny * ray.dir[1] + nz * ray.dir[2]
  if (alongRay === 0) return null
  const [x, y, z] = transformPoint(model, 0, 0, localZ)
  const planeOffset = nx * x + ny * y + nz * z
  const eyeOffset = nx * ray.origin[0] + ny * ray.origin[1] + nz * ray.origin[2]
  const distance = (planeOffset - eyeOffset) / alongRay
  return distance > 0 ? distance : null
}

function surfaceRayDistance(
  ray: Ray, surface: RegisteredSurface, geometry: GpuGeometry, model: Mat4, hit: RayHit,
): number {
  if (geometry.bounds.minZ !== geometry.bounds.maxZ || surface.deformed()) return hit.distance
  // Coplanar triangles can reconstruct different distances through separate inverse matrices.
  return rayDistanceToPlane(ray, model, geometry.bounds.minZ) ?? hit.distance
}

function projectedDepth(viewProj: Mat4, ray: Ray, distance: number): number {
  const z = ray.origin[2] + ray.dir[2] * distance
  const clipZ = (viewProj[10] ?? 0) * z + (viewProj[14] ?? 0)
  const clipW = (viewProj[11] ?? 0) * z + (viewProj[15] ?? 1)
  return clipZ / clipW
}

const MAX_DEPTH_24 = 0xffffff

function sameRenderedDepth(first: number, second: number): boolean {
  // depth24plus allows either normalized 24-bit or 32-bit float storage.
  return Math.fround(first) === Math.fround(second)
    && Math.round(first * MAX_DEPTH_24) === Math.round(second * MAX_DEPTH_24)
}

function passesDepthTest(depth: number, storedDepth: number, test: boolean): boolean {
  const inClipVolume = depth >= 0 && depth <= 1
  return inClipVolume && (!test || depth <= storedDepth || sameRenderedDepth(depth, storedDepth))
}

function raycastSurfaces(host: GpuHost, clientX: number, clientY: number): SurfaceHitResult | null {
  const internal = hostInternals.get(host)
  const ray = scenePointerRay(host, clientX, clientY)
  if (!internal || !ray) return null
  const draws = submittedSurfaceDrawOrder(host.renderer)
  let painted: SurfaceHitResult | null = null
  let storedDepth = 1
  let nearestDistance = Infinity
  for (const id of draws?.keys() ?? internal.surfaces.keys()) {
    const surface = internal.surfaces.get(id)
    if (!surface?.hears() || surface.pointerEvents() === 'none') continue
    const geo = surface.geometry()
    if (!geo) continue
    const worldMat = surface.worldMat()
    const hit = raycastIndexedMesh(
      ray.origin,
      ray.dir,
      worldMat,
      surface.invWorldMat(),
      geo.positions,
      geo.uvs,
      geo.indices,
      geo.bounds,
    )
    if (!hit || !hitPassesSurfaceMask(surface, hit)) continue
    if (!draws) {
      if (hit.distance < nearestDistance) {
        nearestDistance = hit.distance
        painted = { surface, hit }
      }
      continue
    }
    const distance = surfaceRayDistance(ray, surface, geo, worldMat, hit)
    const depth = projectedDepth(host.viewport.viewProj, ray, distance)
    const state = draws.get(id)
    if (!passesDepthTest(depth, storedDepth, state?.depthTest ?? true)) continue
    if (state?.depthWrite !== false) storedDepth = depth
    painted = { surface, hit }
  }
  return painted
}

function hasContentHitMask(host: GpuHost): boolean {
  const internal = hostInternals.get(host)
  if (!internal) return false
  for (const surface of internal.surfaces.values()) {
    if (surface.pointerEvents() === 'content') return true
  }
  return false
}

function updateCanvasCursor(
  canvas: HTMLCanvasElement,
  hitResult: { readonly surface: RegisteredSurface; readonly hit: RayHit } | null,
) {
  const el = hitResult?.surface.element()
  if (!hitResult || !el) {
    canvas.style.cursor = ''
    return
  }
  const r = el.getBoundingClientRect()
  const target = deepestElementAt(
    el,
    r.left + hitResult.hit.u * r.width,
    r.top + (1 - hitResult.hit.v) * r.height,
  )
  canvas.style.cursor = target ? surfaceCursorAt(target) : ''
}

// A touch has no hover, so nothing moves the pointer off a Surface between
// two taps. A canvas left armed after a tap on a relay Surface took every
// later tap over the whole canvas: a control beneath it never saw pointerdown
// or click (2 of 2 taps lost, Chrome 159, 2026-12-05). Only a pointer that can
// hover arms the canvas between presses; a press holds it through its claim.
const canHover = (sample: { readonly pointerType: string }): boolean => sample.pointerType !== 'touch'

function canvasIsTopmostAt(canvas: HTMLCanvasElement, x: number, y: number): boolean {
  const prev = canvas.style.pointerEvents
  canvas.style.pointerEvents = 'auto'
  const top = document.elementFromPoint(x, y)
  canvas.style.pointerEvents = prev
  return top instanceof Node && canvas.contains(top)
}

export function installPointerGate(
  host: GpuHost,
  canvas: HTMLCanvasElement,
  pointerMode: 'scene' | 'surfaces',
): GpuPointerGateHandle {
  const stopDrag = trackDrag()
  const stopWheel = trackWheel()
  const stopFocus = trackFocusModality()
  const stopPlace = trackPointerPlace()

  const claims = new Map<number, RegisteredSurface>()
  let hovered: RegisteredSurface | null = null
  let lastHover: { readonly surface: RegisteredSurface; readonly u: number; readonly v: number } | null = null
  let suppressedClick: { readonly x: number; readonly y: number; readonly until: number } | null = null

  const setSolid = (solid: boolean) => {
    if (pointerMode === 'scene') return
    canvas.style.pointerEvents = solid ? 'auto' : 'none'
    if (!solid) canvas.style.cursor = ''
  }
  setSolid(false)

  const deliverSample = (
    surface: RegisteredSurface,
    u: number,
    v: number,
    kind: 'down' | 'up' | 'move' | 'cancel',
    sample: ForwardPointerSample,
  ) => {
    const el = surface.element()
    if (el) forwardPointer(el, u, v, kind, sample)
  }

  const clearOtherSeededHovers = (keepSurface: RegisteredSurface | null) => {
    const internal = hostInternals.get(host)
    if (!internal) return
    for (const surface of internal.surfaces.values()) {
      if (surface === keepSurface || !surface.hears() || !nativeRoutes.relays(surface)) continue
      const el = surface.element()
      if (el && hasMirroredHover(el)) clearPointerState(el)
    }
  }

  const clearHoveredSurface = () => {
    if (hovered) {
      const prevEl = hovered.element()
      if (prevEl) clearPointerState(prevEl)
      hovered = null
    }
    lastHover = null
    setSolid(false)
  }

  const nativeRoutes = createGpuNativeRouteManager(host, canvas, {
    closeRelay(surface) {
      for (const [pointerId, claimed] of claims) {
        if (claimed === surface) claims.delete(pointerId)
      }
      if (hovered === surface) {
        hovered = null
        lastHover = null
        setSolid(false)
      }
      const el = surface.element()
      if (el) clearPointerState(el)
    },
    rearmRelay(surface) {
      const place = lastPointerPlace()
      const el = surface.element()
      if (!place || place.sample.buttons !== 0 || !canHover(place.sample) || !el) return
      const hitResult = raycastSurfaces(host, place.x, place.y)
      if (hitResult?.surface !== surface || !canvasIsTopmostAt(canvas, place.x, place.y)) return
      setSolid(true)
      hovered = surface
      lastHover = { surface, u: hitResult.hit.u, v: hitResult.hit.v }
      deliverSample(surface, hitResult.hit.u, hitResult.hit.v, 'move', releasedSample(place.sample))
      updateCanvasCursor(canvas, hitResult)
    },
    bridgePage(surface) {
      const pageNode = surface.pageEl()
      const place = lastPointerPlace()
      if (pageNode && place && place.sample.buttons === 0) bridgeHover(pageNode, place.x, place.y)
    },
  }, pointerMode === 'surfaces')
  const relayHit = (x: number, y: number) => {
    const result = raycastSurfaces(host, x, y)
    return result && nativeRoutes.relays(result.surface) ? result : null
  }

  const isSameHoverHit = (topmostHit: SurfaceHitResult | null): boolean =>
    Boolean(
      topmostHit &&
        hovered === topmostHit.surface &&
        lastHover &&
        Math.abs(lastHover.u - topmostHit.hit.u) < 1e-4 &&
        Math.abs(lastHover.v - topmostHit.hit.v) < 1e-4,
    )

  const applyHoverHit = (
    topmostHit: SurfaceHitResult | null,
    sample: ForwardPointerSample,
    force: boolean,
  ) => {
    // A held button with no claimed press on the canvas belongs to the page or another
    // listener: leave canvas pointer-events transparent and avoid poisoning `lastHover`.
    if (sample.buttons !== 0) {
      clearHoveredSurface()
      clearOtherSeededHovers(topmostHit?.surface ?? null)
      return
    }
    if (!force && ((!topmostHit && !hovered) || isSameHoverHit(topmostHit))) {
      if (!topmostHit) clearOtherSeededHovers(null)
      return
    }
    if (hovered && hovered !== topmostHit?.surface) clearHoveredSurface()
    clearOtherSeededHovers(topmostHit?.surface ?? null)
    if (topmostHit) {
      setSolid(canHover(sample))
      hovered = topmostHit.surface
      lastHover = { surface: topmostHit.surface, u: topmostHit.hit.u, v: topmostHit.hit.v }
      deliverSample(topmostHit.surface, topmostHit.hit.u, topmostHit.hit.v, 'move', sample)
      updateCanvasCursor(canvas, topmostHit)
    } else {
      lastHover = null
      setSolid(false)
    }
  }

  const onMove = (e: PointerEvent) => {
    if (!e.isTrusted) return
    const claimed = claims.get(e.pointerId)
    const hitResult = relayHit(e.clientX, e.clientY)
    if (claimed) {
      setSolid(true)
      if (hitResult && hitResult.surface === claimed) {
        deliverSample(claimed, hitResult.hit.u, hitResult.hit.v, 'move', pointerSampleOf(e))
        updateCanvasCursor(canvas, hitResult)
      }
      e.preventDefault()
      e.stopImmediatePropagation()
      return
    }
    const topmostHit = hitResult && canvasIsTopmostAt(canvas, e.clientX, e.clientY) ? hitResult : null
    applyHoverHit(topmostHit, pointerSampleOf(e), true)
  }

  const syncHover = () => {
    let sampledPlace: PointerPlace | null = null
    let sampledHit: SurfaceHitResult | null = null
    let canShareHit: boolean | undefined
    nativeRoutes.stepAll({
      isUnobstructed(surface) {
        for (const claimed of claims.values()) if (claimed === surface) return false
        const place = lastPointerPlace()
        if (!place) return true
        if (sampledPlace === place) return !sampledHit || sampledHit.surface === surface
        const hit = raycastSurfaces(host, place.x, place.y)
        canShareHit ??= !hasContentHitMask(host)
        if (canShareHit) {
          sampledPlace = place
          sampledHit = hit
        }
        return !hit || hit.surface === surface
      },
      invalidateHit() {
        sampledPlace = null
        canShareHit = undefined
      },
    })
    if (claims.size > 0) return
    const place = lastPointerPlace()
    if (!place) return
    const rect = canvas.getBoundingClientRect()
    if (place.x < rect.left || place.x > rect.right || place.y < rect.top || place.y > rect.bottom) {
      applyHoverHit(null, place.sample, false)
      return
    }
    const hitResult = relayHit(place.x, place.y)
    const topmostHit = hitResult && canvasIsTopmostAt(canvas, place.x, place.y) ? hitResult : null
    applyHoverHit(topmostHit, place.sample, false)
  }

  const onDown = (e: PointerEvent) => {
    if (!e.isTrusted) return
    const hitResult = raycastSurfaces(host, e.clientX, e.clientY)
    const coveredNativeTarget = hitResult !== null && nativeRoutes.relayCoveredPress(e.target, hitResult.surface)
    const hearsRelay = hitResult !== null && (coveredNativeTarget || (
      nativeRoutes.relays(hitResult.surface) && canvasIsTopmostAt(canvas, e.clientX, e.clientY)
    ))
    if (!hearsRelay) {
      // The page keeps a tapped element's :hover until the next press lands
      // elsewhere; a Surface's mirrored hover moves on the same press.
      if (hovered && hovered !== hitResult?.surface) clearHoveredSurface()
      return
    }
    if (coveredNativeTarget && e.target instanceof Element && e.target.hasPointerCapture(e.pointerId)) {
      e.target.releasePointerCapture(e.pointerId)
    }
    claims.set(e.pointerId, hitResult.surface)
    setSolid(true)
    suppressedClick = { x: e.clientX, y: e.clientY, until: performance.now() + 1000 }
    e.preventDefault()
    e.stopImmediatePropagation()
    hovered = hitResult.surface
    deliverSample(hitResult.surface, hitResult.hit.u, hitResult.hit.v, 'down', pointerSampleOf(e))
    updateCanvasCursor(canvas, hitResult)
  }

  const onUpOrCancel = (e: PointerEvent) => {
    if (!e.isTrusted) return
    const claimed = claims.get(e.pointerId)
    if (!claimed) return
    claims.delete(e.pointerId)
    const kind = e.type === 'pointercancel' ? 'cancel' : 'up'
    const hitResult = relayHit(e.clientX, e.clientY)
    const el = claimed.element()
    if (el && hitResult && hitResult.surface === claimed) {
      forwardPointer(el, hitResult.hit.u, hitResult.hit.v, kind, pointerSampleOf(e))
      forwardPointer(el, hitResult.hit.u, hitResult.hit.v, 'move', releasedSample(pointerSampleOf(e)))
      setSolid(canHover(e))
      updateCanvasCursor(canvas, hitResult)
    } else if (el) {
      forwardPointer(el, 0, 0, 'cancel', pointerSampleOf(e))
      clearPointerState(el)
      hovered = null
      lastHover = null
      setSolid(false)
    }
    e.preventDefault()
    e.stopImmediatePropagation()
  }

  const onClick = (e: MouseEvent) => {
    if (isRelayed(e) || !e.isTrusted || !suppressedClick) return
    if (performance.now() > suppressedClick.until) {
      suppressedClick = null
      return
    }
    if (Math.hypot(e.clientX - suppressedClick.x, e.clientY - suppressedClick.y) <= 8) {
      e.preventDefault()
      e.stopImmediatePropagation()
      suppressedClick = null
    }
  }

  const onWheel = (e: WheelEvent) => {
    if (!e.isTrusted) return
    const hitResult = relayHit(e.clientX, e.clientY)
    const el = hitResult?.surface.element()
    if (!hitResult || !el || !canvasIsTopmostAt(canvas, e.clientX, e.clientY)) return
    const r = el.getBoundingClientRect()
    const x = r.left + hitResult.hit.u * r.width
    const y = r.top + (1 - hitResult.hit.v) * r.height
    if (forwardWheel(el, x, y, { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode })) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }

  document.addEventListener('pointermove', onMove, { capture: true, passive: false })
  document.addEventListener('pointerdown', onDown, { capture: true, passive: false })
  document.addEventListener('pointerup', onUpOrCancel, { capture: true, passive: false })
  document.addEventListener('pointercancel', onUpOrCancel, { capture: true, passive: false })
  document.addEventListener('click', onClick, true)
  document.addEventListener('wheel', onWheel, { capture: true, passive: false })

  return {
    syncHover,
    dispose() {
      nativeRoutes.dispose()
      document.removeEventListener('pointermove', onMove, true)
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUpOrCancel, true)
      document.removeEventListener('pointercancel', onUpOrCancel, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('wheel', onWheel, true)
      stopDrag()
      stopWheel()
      stopFocus()
      stopPlace()
    },
  }
}
