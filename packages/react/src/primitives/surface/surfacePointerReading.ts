// Pointer reading — what stands at a client point, from one Surface's side.
//
// Ownership: the native route takes a reading for each pointer event and frame
// and decides what to do with it. `surfaceOverlap.ts` ranks the Surfaces and
// `surfaceOcclusion.ts` finds the scene meshes.

import * as THREE from 'three'
import { sceneMeshCovers } from './surfaceOcclusion'
import { surfaceInFront, takesRay, type OverlappingSurface } from './surfaceOverlap'

/** What stands at the pointer, from one Surface's side. */
export interface PointerReading {
  readonly x: number
  readonly y: number
  readonly covered: boolean
  /** The nearer Surface that takes the pointer, null when none does. */
  readonly front: OverlappingSurface | null
  /** Does this Surface's own hit region take the pointer? */
  readonly takes: () => boolean
}

/** The mesh and the view a pointer reading is taken through. */
export interface PointedSurface {
  readonly mesh: THREE.Mesh
  readonly camera: THREE.Camera
  readonly glCanvas: HTMLCanvasElement
}

const offSurface = (x: number, y: number): PointerReading => ({ x, y, covered: false, front: null, takes: () => false })

/**
 * Does a nearer Surface or scene mesh cover `input.mesh` at viewport point
 * (x, y)? The Surface's own plane answers first, so a pointer anywhere else
 * costs one quad intersect and no scene walk.
 */
export function readPointerAt(input: PointedSurface, raycaster: THREE.Raycaster, x: number, y: number): PointerReading {
  const rect = input.glCanvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0 || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return offSurface(x, y)
  input.camera.updateMatrixWorld()
  input.mesh.updateWorldMatrix(true, false)
  raycaster.setFromCamera(
    new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1),
    input.camera,
  )
  const hits: THREE.Intersection[] = []
  THREE.Mesh.prototype.raycast.call(input.mesh, raycaster, hits)
  if (hits.length === 0) return offSurface(x, y)
  const nearest = Math.min(...hits.map((hit) => hit.distance))
  const front = surfaceInFront(input.mesh, raycaster, nearest)
  const covered = front !== null || sceneMeshCovers(input.mesh, raycaster, nearest)
  return { x, y, covered, front, takes: () => !covered && takesRay(input.mesh, raycaster) }
}
