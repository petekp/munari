// The Surface under a client point — eye-ray projection, rounded-corner and
// content pointer masks, and the order of the draws the renderer submitted
// (decisions.md #33). While a Surface or the camera moves, both are the ones
// on screen, which `previousMesh.ts` keeps.
//
// Ownership: this module reads poses, meshes and draw order. It writes nothing
// on the page and holds no pointer state; `gpuPointerGate.ts` does.

import {
  deepestElementAt, flatCardVertices, outlineFor, projectedOutline, surfaceCursorAt, surfaceRadiusSd, type CanvasBox, type HitOutline,
} from '@munari/core'
import { mat4Multiply, rayFromNdc, raycastIndexedMesh, uvOnTrianglePlane, type Mat4, type MeshHit, type Ray, type RayHit } from './math'
import { hostInternals, type GpuHost, type RegisteredSurface, type ViewMapping } from './host'
import type { GpuRenderer } from './gpuGeometry'
import { previousMeshesFor, type HitCamera, type HitMesh } from './previousMesh'
import { drawnCentreOn } from '../primitives/surface/drawnCentre'

export interface SurfaceHitResult {
  readonly surface: RegisteredSurface
  readonly hit: MeshHit
}

/** Where a hover last was on a Surface. */
export interface HoverPlace {
  readonly surface: RegisteredSurface
  readonly u: number
  readonly v: number
}

/** Where a held press last was: its newest uv, and the triangle of its newest hit. */
export interface HeldPlace {
  u: number
  v: number
  triangle: number
  outside?: boolean
}

interface SurfaceDrawOrder {
  /** The Surfaces whose cards drew color in the last submission, in the order they drew. */
  readonly submitted: ReadonlySet<string> | null
  begin(): Set<string>
  commit(): void
}

const rendererDrawOrders = new WeakMap<GpuRenderer, SurfaceDrawOrder>()

export function surfaceDrawOrderFor(renderer: GpuRenderer): SurfaceDrawOrder {
  const existing = rendererDrawOrders.get(renderer)
  if (existing) return existing
  let submitted: Set<string> | null = null
  let pending = new Set<string>()
  const order: SurfaceDrawOrder = {
    get submitted() { return submitted },
    begin() {
      pending.clear()
      return pending
    },
    commit() {
      const previous = submitted
      submitted = pending
      pending = previous ?? new Set()
    },
  }
  rendererDrawOrders.set(renderer, order)
  return order
}

function submittedSurfaceDrawOrder(renderer: GpuRenderer | null) {
  return renderer ? rendererDrawOrders.get(renderer)?.submitted : null
}

/** The client point of a hit on the element its Surface draws: v runs up the mesh, y down the page. */
function clientPointOn(el: HTMLElement, hit: RayHit) {
  const r = el.getBoundingClientRect()
  return { x: r.left + hit.u * r.width, y: r.top + (1 - hit.v) * r.height }
}

export function cursorForHit(result: SurfaceHitResult): string {
  const el = result.surface.element()
  if (!el) return ''
  const { x, y } = clientPointOn(el, result.hit)
  const target = deepestElementAt(el, x, y)
  return target ? surfaceCursorAt(target) : ''
}

function passesOutline(surface: RegisteredSurface, hit: RayHit, view?: ViewMapping | null): boolean {
  if (hit.u < 0 || hit.u > 1 || hit.v < 0 || hit.v > 1) return false
  if (view) {
    const [left, bottom, right, top] = view.clip
    if (hit.u < left || hit.u > right || hit.v < bottom || hit.v > top) return false
  }
  const radii = view?.radii ?? surface.radii()
  if (radii.some((v) => v > 0)) {
    const [w, h] = view?.size ?? surface.size()
    if (surfaceRadiusSd(hit.u, hit.v, w, h, radii) > 0) return false
  }
  return true
}

function passesContent(surface: RegisteredSurface, hit: RayHit): boolean {
  if (surface.pointerEvents() === 'content') {
    const el = surface.element()
    if (el) {
      const { x, y } = clientPointOn(el, hit)
      const target = deepestElementAt(el, x, y)
      if (!target || getComputedStyle(target).pointerEvents === 'none') return false
    }
  }
  return true
}

export function hitPassesSurfaceMask(surface: RegisteredSurface, hit: RayHit): boolean {
  return passesOutline(surface, hit) && passesContent(surface, hit)
}

function hitCameraOf({ renderer, viewport }: GpuHost): HitCamera {
  return (renderer && previousMeshesFor(renderer).cameraOnScreen()) ?? viewport
}

function scenePointerRay(host: GpuHost, camera: HitCamera, clientX: number, clientY: number, pastCanvas = false) {
  const rect = host.canvas?.getBoundingClientRect()
  if (!rect || rect.width <= 0 || rect.height <= 0) return null
  const onCanvas = clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom
  if (!onCanvas && !pastCanvas) return null
  const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1
  const ndcY = -(((clientY - rect.top) / rect.height) * 2 - 1)
  return rayFromNdc({
    ndcX,
    ndcY,
    camPos: [camera.cameraX, camera.cameraY, camera.cameraZ],
    invViewProj: camera.invViewProj,
  })
}

function isInCameraRange(viewProj: Mat4, ray: Ray, distance: number): boolean {
  const z = ray.origin[2] + ray.dir[2] * distance
  const clipZ = (viewProj[10] ?? 0) * z + (viewProj[14] ?? 0)
  const clipW = (viewProj[11] ?? 0) * z + (viewProj[15] ?? 1)
  return clipZ >= 0 && clipZ <= clipW
}

function hitMeshOf(renderer: GpuRenderer | null, surface: RegisteredSurface): HitMesh | null {
  const onScreen = renderer && previousMeshesFor(renderer).onScreen(surface.id)
  if (onScreen) return onScreen
  const geometry = surface.geometry()
  if (!geometry) return null
  const { positions, uvs, indices, bounds } = geometry
  return { positions, uvs, indices, bounds, viewMapping: surface.viewMapping?.(), deformed: surface.deformed(), worldMat: surface.worldMat(), invWorldMat: surface.invWorldMat() }
}

/** The Surface under a client point, each where the frame on screen shows it (previousMesh.ts). */
export function raycastSurfaces(host: GpuHost, clientX: number, clientY: number): SurfaceHitResult | null {
  const internal = hostInternals.get(host)
  const camera = hitCameraOf(host)
  const ray = scenePointerRay(host, camera, clientX, clientY)
  if (!internal || !ray) return null
  const draws = submittedSurfaceDrawOrder(host.renderer)
  let painted: SurfaceHitResult | null = null
  let nearestDistance = Infinity
  for (const id of draws ?? internal.surfaces.keys()) {
    const surface = internal.surfaces.get(id)
    if (!surface?.hears() || surface.pointerEvents() === 'none') continue
    const mesh = hitMeshOf(host.renderer, surface)
    if (!mesh) continue
    const { worldMat, invWorldMat, positions, uvs, indices, bounds } = mesh
    const local = raycastIndexedMesh(ray.origin, ray.dir, worldMat, invWorldMat, positions, uvs, indices, bounds)
    const view = mesh.viewMapping
    if (!local || view === null) continue
    let hit = local
    if (view) {
      if (!passesOutline(surface, local, view)) continue
      const point = view.sourcePoint(local.u, local.v)
      if (!point) continue
      hit = { ...local, ...point }
      if (!passesContent(surface, hit)) continue
    } else if (!hitPassesSurfaceMask(surface, hit)) continue
    if (!draws) {
      if (hit.distance < nearestDistance) {
        nearestDistance = hit.distance
        painted = { surface, hit }
      }
      continue
    }
    if (isInCameraRange(camera.viewProj, ray, hit.distance)) painted = { surface, hit }
  }
  return painted
}

/**
 * The outline of each Surface that hears and that `relays` accepts, where the frame on screen shows it. A hole in
 * the content of a `pointerEvents="content"` Surface stays inside its outline.
 */
export function hitOutlines(host: GpuHost, box: CanvasBox, relays: (surface: RegisteredSurface) => boolean): HitOutline[] {
  const internal = hostInternals.get(host)
  const outlines: HitOutline[] = []
  if (!internal) return outlines
  const { viewProj } = hitCameraOf(host)
  for (const id of submittedSurfaceDrawOrder(host.renderer) ?? internal.surfaces.keys()) {
    const surface = internal.surfaces.get(id)
    if (!surface?.hears() || surface.pointerEvents() === 'none' || !relays(surface)) continue
    const mesh = hitMeshOf(host.renderer, surface)
    if (!mesh || mesh.viewMapping === null) continue
    const { positions, uvs, viewMapping, deformed, worldMat } = mesh
    const isWholeCard = !deformed && !viewMapping
    const clipFromMesh = mat4Multiply(viewProj, worldMat)
    const size = surface.size()
    const radii = surface.radii()
    // The copy `previousMesh.ts` keeps of a bending mesh has no version.
    const geometry = surface.geometry()
    const version = isWholeCard || positions === geometry?.positions ? geometry?.positionsVersion : NaN
    const key = [box.width, box.height, ...clipFromMesh, positions, uvs, version, isWholeCard, ...size, ...radii]
    const outline = outlineFor(surface, key, () => isWholeCard
      ? projectedOutline(flatCardVertices(positions, uvs, size, radii), clipFromMesh, box)
      : projectedOutline(positions, clipFromMesh, box, uvs))
    if (outline) outlines.push(outline)
  }
  return outlines
}

/**
 * Moves `place` to where a pointer that pressed `surface` is now. Past the
 * mesh's edge it goes on along the plane of the last triangle hit, and where the
 * ray has no place on that plane it stays (decisions.md #132).
 */
export function moveHeldPlace(host: GpuHost, surface: RegisteredSurface, place: HeldPlace, clientX: number, clientY: number): boolean {
  const ray = scenePointerRay(host, hitCameraOf(host), clientX, clientY, true)
  const mesh = hitMeshOf(host.renderer, surface)
  if (!ray || !mesh) return !surface.viewMapping
  const { worldMat, invWorldMat, positions, uvs, indices, bounds } = mesh
  const hit = raycastIndexedMesh(ray.origin, ray.dir, worldMat, invWorldMat, positions, uvs, indices, bounds)
  if (hit) place.triangle = hit.triangle
  const at = hit ?? uvOnTrianglePlane(ray, invWorldMat, positions, uvs, indices, place.triangle)
  if (!at) return true
  if (mesh.viewMapping === null) return false
  const point = mesh.viewMapping ? mesh.viewMapping.sourcePoint(at.u, at.v) : at
  if (!point) return false
  if (mesh.viewMapping) place.outside = !hit || !passesOutline(surface, hit, mesh.viewMapping)
  place.u = point.u
  place.v = point.v
  return true
}

/** Where the user sees the centre of `element` in `sourceHost`, or null when no Surface of this canvas draws that host. */
export function drawnCentreOf(host: GpuHost, element: Element, sourceHost: HTMLElement): { x: number; y: number } | null {
  if (!host.canvas) return null
  for (const surface of hostInternals.get(host)?.surfaces.values() ?? []) {
    const root = surface.element()
    if (!root || !surface.hears() || surface.sourceHost() !== sourceHost) continue
    const mesh = hitMeshOf(host.renderer, surface)
    if (!mesh) continue
    const center = drawnCentreOn(mesh, mat4Multiply(hitCameraOf(host).viewProj, mesh.worldMat), host.canvas, root, element)
    if (center) return center
  }
  return null
}

export function hasContentHitMask(host: GpuHost): boolean {
  const internal = hostInternals.get(host)
  if (!internal) return false
  for (const surface of internal.surfaces.values()) {
    if (surface.pointerEvents() === 'content') return true
  }
  return false
}

export const isSamePlace = (last: HoverPlace | null, { surface, hit }: SurfaceHitResult): boolean =>
  last !== null && last.surface === surface && Math.abs(last.u - hit.u) < 1e-4 && Math.abs(last.v - hit.v) < 1e-4
