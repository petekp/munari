// Pointer reading — what stands at a client point, from one Surface's side.
//
// Ownership: the native route takes a reading for each pointer event and frame
// and decides what to do with it. `surfaceOverlap.ts` ranks the Surfaces and
// `surfaceOcclusion.ts` finds the scene meshes. The gate and the pointer look
// aim their own rays through `pointOnCanvas`.

import * as THREE from 'three'
import { sceneMeshCovers } from './surfaceOcclusion'
import { isBehindSurface, takesRay } from './surfaceOverlap'

/** What stands at the pointer, from one Surface's side. */
export interface PointerReading {
  readonly x: number
  readonly y: number
  readonly covered: boolean
  /** Is what covers it another Surface? */
  readonly behindSurface: boolean
  /** Does this Surface's own hit region take the pointer? */
  readonly takes: () => boolean
}

/** The mesh and the view a pointer reading is taken through. */
export interface PointedSurface {
  readonly mesh: THREE.Mesh
  readonly camera: THREE.Camera
  readonly glCanvas: HTMLCanvasElement
}

const offSurface = (x: number, y: number): PointerReading => ({ x, y, covered: false, behindSurface: false, takes: () => false })

/** Viewport point (x, y) in the camera's device coordinates, or null off the canvas. */
export function pointOnCanvas(canvas: HTMLCanvasElement, x: number, y: number): THREE.Vector2 | null {
  const rect = canvas.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0 || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null
  return new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1)
}

/** Aim `raycaster` at viewport point (x, y) on this frame's poses. False off the canvas. */
export function aimAt(input: PointedSurface, raycaster: THREE.Raycaster, x: number, y: number): boolean {
  const point = pointOnCanvas(input.glCanvas, x, y)
  if (!point) return false
  input.camera.updateMatrixWorld()
  input.mesh.updateWorldMatrix(true, false)
  raycaster.setFromCamera(point, input.camera)
  return true
}

const nearestOf = (hits: readonly THREE.Intersection[]) => Math.min(...hits.map((hit) => hit.distance))

/**
 * Does a nearer Surface or scene mesh cover `input.mesh` at viewport point
 * (x, y)? The Surface's own plane answers first, so a pointer anywhere else
 * costs one quad intersect and no scene walk.
 */
export function readPointerAt(input: PointedSurface, raycaster: THREE.Raycaster, x: number, y: number): PointerReading {
  if (!aimAt(input, raycaster, x, y)) return offSurface(x, y)
  const hits: THREE.Intersection[] = []
  THREE.Mesh.prototype.raycast.call(input.mesh, raycaster, hits)
  if (hits.length === 0) return offSurface(x, y)
  const nearest = nearestOf(hits)
  const behindSurface = isBehindSurface(input.mesh, raycaster, nearest)
  const covered = behindSurface || sceneMeshCovers(input.mesh, raycaster, nearest)
  return { x, y, covered, behindSurface, takes: () => !covered && takesRay(input.mesh, raycaster) }
}
