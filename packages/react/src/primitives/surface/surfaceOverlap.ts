// Surface overlap — which Surface takes the pointer where several stand along
// one ray (decisions.md #145).
//
// The law: the nearest Surface that takes the ray wins, as React Three Fiber
// gives a relayed event to the nearest hit and SurfaceMesh stops it there. The
// native route asks the same question, because the browser picks among lifted
// hosts by page order. A Surface takes a ray through its own hit region, so
// `pointerEvents="none"`, content holes, rounded corners and an authored
// raycast that opts out all let the ray through. So do a hidden Surface and
// `inert` content. A Surface whose host stands inside another's never covers it:
// the browser already stacks the inner host on top. Near ties go to neither, and
// page order decides, as it does for Surfaces matched to their page boxes.
//
// The fault: every Surface was exempt from the occlusion walk, so a covered one
// rode, and with the front card earlier in the page the covered card took the
// hover and the press (M2, headless Chrome 159, 23 Dec 2026).
//
// Ownership: useSurfacePointerRegion registers each mesh. The native route asks who stands in
// front, and a relaying Surface's raycast asks whether that one rides.

import * as THREE from 'three'
import { isShown } from './surfaceCulling'
import { isCloser, onPointerLayers, sceneRoot } from './surfaceOcclusion'

export interface OverlappingSurface {
  /** The Surface's hit region, whichever route it is on. */
  readonly takesRay: THREE.Object3D['raycast']
  readonly host: () => HTMLElement | null
  readonly root: () => HTMLElement | null
  readonly riding: () => boolean
  /** Relay one press that the browser aimed at another Surface's host. */
  readonly relayPress: (pointerId: number) => void
}

const overlapping = new Map<THREE.Object3D, OverlappingSurface>()
let moves = 0

export function registerOverlap(mesh: THREE.Object3D, surface: OverlappingSurface): () => void {
  overlapping.set(mesh, surface)
  return () => {
    if (overlapping.get(mesh) === surface) overlapping.delete(mesh)
  }
}

/** Count one lift or park, which can change what stands above another host. */
export function noteRouteMove(): void {
  moves++
}

export function routeMoves(): number {
  return moves
}

export function insideRidingHost(element: Element): boolean {
  for (const surface of overlapping.values()) if (surface.riding() && surface.host()?.contains(element)) return true
  return false
}

export function takesRay(mesh: THREE.Object3D, raycaster: THREE.Raycaster): boolean {
  const hits: THREE.Intersection[] = []
  overlapping.get(mesh)?.takesRay.call(mesh, raycaster, hits)
  return hits.length > 0
}

/**
 * Every other Surface that rides where `raycaster` points relays one press, so
 * none stands above the canvas that hears it. A riding host is a flat quad, so its
 * plane alone says where it stands. Its hit region does not: a control over two
 * cards covers both, and the second card's host kept a tap from the control
 * (Chrome 159, 2026-12-31).
 */
export function relayPressAt(mesh: THREE.Object3D, raycaster: THREE.Raycaster, pointerId: number): void {
  const scene = sceneRoot(mesh)
  for (const [other, surface] of overlapping) {
    if (other === mesh || !surface.riding() || sceneRoot(other) !== scene) continue
    const hits: THREE.Intersection[] = []
    THREE.Mesh.prototype.raycast.call(other, raycaster, hits)
    if (hits.length > 0) surface.relayPress(pointerId)
  }
}

/** Does another Surface in `mesh`'s scene take `raycaster`'s ray strictly nearer than `distance`? */
export function isBehindSurface(
  mesh: THREE.Object3D,
  raycaster: THREE.Raycaster,
  distance: number,
  counts: (surface: OverlappingSurface) => boolean = () => true,
): boolean {
  if (overlapping.size < 2) return false
  const ownHost = overlapping.get(mesh)?.host()
  const scene = sceneRoot(mesh)
  const { far } = raycaster
  // A hit region walks the scene for each hit it finds, so a Surface behind
  // this one must miss.
  raycaster.far = Math.min(far, distance)
  try {
    for (const [other, surface] of overlapping) {
      if (other === mesh || !counts(surface) || sceneRoot(other) !== scene) continue
      if (!isShown(other) || !onPointerLayers(mesh, other)) continue
      const standsInside = ownHost?.contains(surface.host()) === true
      if (standsInside) continue
      const hits: THREE.Intersection[] = []
      surface.takesRay.call(other, raycaster, hits)
      if (hits.some((hit) => isCloser(hit.distance, distance)) && !surface.root()?.closest('[inert]')) return true
    }
    return false
  } finally {
    raycaster.far = far
  }
}
