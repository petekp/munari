// The Surface hit region — which ray hits on a presented Surface count as
// pointer input.
//
// Declining HERE rather than inside the handlers is the whole point: an
// intersection r3f never sees is one it never counts as a hover, so the
// Surface behind keeps the pointer instead of being told it lost it. That
// is what makes a floating layer possible — its slab is full panel size
// and stands in front of the panel it belongs to, so with `'geometry'`
// the moment a popover opened the layer caught every ray, the panel
// behind went dead, and — hearing `pointerOut` — dismissed the very thing
// that had just opened.
//
// Ownership: useSurfacePointerRegion installs the raycast, and SurfaceMesh
// supplies its current state through the readers below. Every relay consumer
// asks through it: CanvasPointerGate, R3F delivery and the arrival move. The
// native route asks the same region through surfaceOverlap.ts. Where a
// Surface declines a ray for a control standing on it, CanvasPointerGate asks
// `surfaceOfControlAt` here.

import * as THREE from 'three'
import type { RootState } from '@react-three/fiber'
import { deepestElementAt, surfaceRadiusSd } from '@munari/core'
import type { SurfacePointerEvents } from './SurfaceMesh'
import { nearestControl, sceneMeshCovers } from './surfaceOcclusion'
import { isBehindSurface, ridesAt, type OverlappingSurface } from './surfaceOverlap'

/** The presenter state the hit region reads at each ray. */
export interface SurfaceHitRegionState {
  readonly hears: () => boolean
  readonly riding: () => boolean
  readonly authoredRaycast: () => THREE.Object3D['raycast'] | undefined
  readonly pointerEvents: () => SurfacePointerEvents
  readonly element: () => HTMLElement | null
  readonly radii: () => [number, number, number, number]
  readonly size: () => readonly [number, number]
  readonly canvas: () => HTMLCanvasElement
}

const _screen = new THREE.Vector3()

/** Where a hit stands on the page. The content is there only while it rides. */
function clientPointOf(hit: THREE.Intersection, camera: THREE.Camera, canvas: HTMLCanvasElement) {
  const rect = canvas.getBoundingClientRect()
  _screen.copy(hit.point).project(camera)
  return { x: rect.left + ((_screen.x + 1) / 2) * rect.width, y: rect.top + ((1 - _screen.y) / 2) * rect.height }
}

const rides = (surface: OverlappingSurface) => surface.riding()

/**
 * The relay's raycast: the hit region while the renderer canvas owns the
 * pointer. A Surface that rides in front keeps the ray, though its own mesh
 * declines it.
 */
export function surfaceHitRegion(state: SurfaceHitRegionState): THREE.Object3D['raycast'] {
  const takesRay = surfacePointerRegion(state)
  return function (this: THREE.Mesh, raycaster, intersects) {
    // While the parked canvas rides over the renderer the browser owns
    // the pointer, and a hit here would relay a synthetic copy of an
    // event the DOM already received natively. Asked of the rig itself,
    // not of route state, so it cannot be a frame stale.
    if (state.riding()) return
    const hits: THREE.Intersection[] = []
    takesRay.call(this, raycaster, hits)
    for (const hit of hits) if (!isBehindSurface(this, raycaster, hit.distance, rides)) intersects.push(hit)
  }
}

/**
 * The Surface whose control takes `raycaster`'s ray, or null. A control behind a
 * lifted Surface or a nearer scene mesh takes none. A Surface that relays is
 * asked through its own raycast, so only the riding ones are asked here.
 */
export function surfaceOfControlAt(canvas: Pick<RootState, 'raycaster' | 'internal' | 'scene'>, raycaster: THREE.Raycaster): THREE.Object3D | null {
  const control = nearestControl(canvas, raycaster)
  if (!control) return null
  const { surface, distance } = control
  const isBehindContent = ridesAt(surface, raycaster) || isBehindSurface(surface, raycaster, distance, rides)
  return isBehindContent || sceneMeshCovers(surface, raycaster, distance) ? null : surface
}

/** Where a Surface takes the pointer, whichever route delivers it. */
export function surfacePointerRegion(state: SurfaceHitRegionState): THREE.Object3D['raycast'] {
  return function (this: THREE.Mesh, raycaster, intersects) {
    // Input follows the eye (crossingPointer, decisions.md #33). While
    // the canvas is not the presented side this mesh is not pointer
    // geometry: the gate never goes solid, so a lifting-phase click
    // reaches the page copy the viewer is actually looking at instead
    // of relaying to the parked one.
    if (!state.hears()) return
    const cast = state.authoredRaycast() ?? THREE.Mesh.prototype.raycast
    const mode = state.pointerEvents()
    if (mode === 'none') return
    const el = state.element()
    if (mode === 'content' && !el) return
    const hits: THREE.Intersection[] = []
    cast.call(this, raycaster, hits)
    if (hits.length === 0) return
    const radii = state.radii()
    const rounded = radii.some((r) => r > 0)
    const rect = mode === 'content' && el ? el.getBoundingClientRect() : null
    for (const hit of hits) {
      if (rect && el) {
        if (!hit.uv) continue
        const at = state.riding()
          ? clientPointOf(hit, raycaster.camera, state.canvas())
          : { x: rect.left + hit.uv.x * rect.width, y: rect.top + (1 - hit.uv.y) * rect.height }
        if (!deepestElementAt(el, at.x, at.y)) continue
      } else if (rounded && hit.uv) {
        // A rounded surface's corners are not surface. The same SDF as
        // the material mask, on the RAW uv, so a ray and a fragment
        // agree about where the corner ends.
        const [width, height] = state.size()
        if (surfaceRadiusSd(hit.uv.x, hit.uv.y, width, height, radii) > 0) continue
      }
      if (sceneMeshCovers(this, raycaster, hit.distance)) continue
      intersects.push(hit)
    }
  }
}
