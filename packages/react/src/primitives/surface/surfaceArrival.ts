// Pointer arrival — where the pointer's last trusted position lands in a
// Surface's uv when the Surface gains the pointer without a pointer event.
//
// The law: a match-dom mesh stands on the page box, so the box maps client
// coordinates to uv. A manual mesh is wherever the scene put it, and the page
// box would stamp hover on content the pointer is not over, so the mesh
// itself answers through the same instance raycast every live pointer event
// uses, hit policy and corner mask included.
//
// Ownership: SurfaceMesh asks this when the route hands it the pointer and
// re-arms hover with one forwarded move at the answer.

import * as THREE from 'three'
import { rectIsMeasurable, type PointerPlace } from '@munari/core'

interface ClientPoint {
  x: number
  y: number
}

/** A pointer arrival in a Surface's own texture coordinates. */
export interface ArrivalUv {
  u: number
  v: number
}

/** What the native route reads of the pointer's last trusted place. */
export function pointerOf(place: PointerPlace | null) {
  return place ? { x: place.x, y: place.y, buttons: place.sample.buttons } : null
}

/** The uv of `place` on a match-dom Surface's page box, or null off the box. */
export function pageArrivalUv(place: ClientPoint, pageBox: Element | null): ArrivalUv | null {
  const rect = pageBox?.getBoundingClientRect()
  if (!rect || !rectIsMeasurable(rect)) return null
  const outside = place.x < rect.left || place.x > rect.right || place.y < rect.top || place.y > rect.bottom
  if (outside) return null
  return {
    u: (place.x - rect.left) / rect.width,
    v: 1 - (place.y - rect.top) / rect.height,
  }
}

/** The uv where `camera`'s ray through `place` meets `mesh`, or null on a miss. */
export function meshArrivalUv(
  place: ClientPoint,
  mesh: THREE.Mesh | null,
  canvas: HTMLCanvasElement,
  camera: THREE.Camera,
): ArrivalUv | null {
  if (!mesh) return null
  const rect = canvas.getBoundingClientRect()
  if (!rectIsMeasurable(rect)) return null
  camera.updateMatrixWorld()
  mesh.updateWorldMatrix(true, false)
  const raycaster = new THREE.Raycaster()
  raycaster.setFromCamera(
    new THREE.Vector2(
      ((place.x - rect.left) / rect.width) * 2 - 1,
      -((place.y - rect.top) / rect.height) * 2 + 1,
    ),
    camera,
  )
  const hits: THREE.Intersection[] = []
  mesh.raycast(raycaster, hits)
  const uv = hits.sort((a, b) => a.distance - b.distance)[0]?.uv
  if (!uv) return null
  return { u: uv.x, v: uv.y }
}
