// The Surface under a client point — eye-ray projection, rounded-corner and
// content pointer masks, and the depth test of the draws the renderer
// submitted (decisions.md #33). While a Surface moves, its mesh is the one on
// screen, which `previousMesh.ts` keeps.
//
// Ownership: this module reads poses, meshes and draw order. It writes nothing
// on the page and holds no pointer state; `gpuPointerGate.ts` does.

import { deepestElementAt, surfaceRadiusSd } from '@munari/core'
import type { SurfaceDepth } from './surfacePipelineDepth'
import { mat4Multiply, rayFromNdc, raycastIndexedMesh, transformPoint, type Mat4, type Ray, type RayHit } from './math'
import { hostInternals, type GpuHost, type RegisteredSurface } from './host'
import type { GpuRenderer } from './gpuGeometry'
import { previousMeshesFor, type HitMesh } from './previousMesh'
import { drawnCentreOn } from '../primitives/surface/drawnCentre'

type SubmittedDraws = Map<string, SurfaceDepth | undefined>

export interface SurfaceHitResult {
  readonly surface: RegisteredSurface
  readonly hit: RayHit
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

/** The client point of a hit on the element its Surface draws: v runs up the mesh, y down the page. */
export function clientPointOn(el: HTMLElement, hit: RayHit) {
  const r = el.getBoundingClientRect()
  return { x: r.left + hit.u * r.width, y: r.top + (1 - hit.v) * r.height }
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
      const { x, y } = clientPointOn(el, hit)
      const target = deepestElementAt(el, x, y)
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
  ray: Ray, { bounds, deformed, worldMat }: HitMesh, hit: RayHit,
): number {
  if (bounds.minZ !== bounds.maxZ || deformed) return hit.distance
  // Coplanar triangles can reconstruct different distances through separate inverse matrices.
  return rayDistanceToPlane(ray, worldMat, bounds.minZ) ?? hit.distance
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

function hitMeshOf(renderer: GpuRenderer | null, surface: RegisteredSurface): HitMesh | null {
  const onScreen = renderer && previousMeshesFor(renderer).onScreen(surface.id)
  if (onScreen) return onScreen
  const geometry = surface.geometry()
  if (!geometry) return null
  const { positions, uvs, indices, bounds } = geometry
  return { positions, uvs, indices, bounds, deformed: surface.deformed(), worldMat: surface.worldMat(), invWorldMat: surface.invWorldMat() }
}

/** The Surface under a client point, each where the frame on screen shows it (previousMesh.ts). */
export function raycastSurfaces(host: GpuHost, clientX: number, clientY: number): SurfaceHitResult | null {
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
    const mesh = hitMeshOf(host.renderer, surface)
    if (!mesh) continue
    const { worldMat, invWorldMat, positions, uvs, indices, bounds } = mesh
    const hit = raycastIndexedMesh(ray.origin, ray.dir, worldMat, invWorldMat, positions, uvs, indices, bounds)
    if (!hit || !hitPassesSurfaceMask(surface, hit)) continue
    if (!draws) {
      if (hit.distance < nearestDistance) {
        nearestDistance = hit.distance
        painted = { surface, hit }
      }
      continue
    }
    const distance = surfaceRayDistance(ray, mesh, hit)
    const depth = projectedDepth(host.viewport.viewProj, ray, distance)
    const state = draws.get(id)
    if (!passesDepthTest(depth, storedDepth, state?.depthTest ?? true)) continue
    if (state?.depthWrite !== false) storedDepth = depth
    painted = { surface, hit }
  }
  return painted
}

/** Where the user sees the centre of `element` in `sourceHost`, or null when no Surface of this canvas draws that host. */
export function drawnCentreOf(host: GpuHost, element: Element, sourceHost: HTMLElement): { x: number; y: number } | null {
  if (!host.canvas) return null
  for (const surface of hostInternals.get(host)?.surfaces.values() ?? []) {
    const root = surface.element()
    if (!root || surface.sourceHost() !== sourceHost) continue
    const mesh = hitMeshOf(host.renderer, surface)
    return mesh && drawnCentreOn(mesh, mat4Multiply(host.viewport.viewProj, mesh.worldMat), host.canvas, root, element)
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
