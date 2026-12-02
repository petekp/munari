// The focus ring's screen rectangle — a group's world bounds projected to
// canvas CSS px, the rectangle reading order and the ring sort by.
import * as THREE from 'three'
import type { OrderRect } from '../lib/focusTree'

const _box = new THREE.Box3()
const _corner = new THREE.Vector3()

/** Projected screen-space AABB of an object, or null when it has no volume
 *  or sits entirely behind the camera (those groups ring-order last, in
 *  registration order). */
export function screenRect(
  obj: THREE.Object3D,
  camera: THREE.Camera,
  el: HTMLCanvasElement,
): Omit<OrderRect, 'id'> | null {
  _box.setFromObject(obj)
  if (_box.isEmpty()) return null
  const w = el.clientWidth
  const h = el.clientHeight
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let anyInFront = false
  for (let i = 0; i < 8; i++) {
    _corner.set(
      i & 1 ? _box.max.x : _box.min.x,
      i & 2 ? _box.max.y : _box.min.y,
      i & 4 ? _box.max.z : _box.min.z,
    )
    _corner.project(camera)
    if (_corner.z > -1 && _corner.z < 1) anyInFront = true
    const sx = ((_corner.x + 1) / 2) * w
    const sy = ((1 - _corner.y) / 2) * h
    if (sx < minX) minX = sx
    if (sy < minY) minY = sy
    if (sx > maxX) maxX = sx
    if (sy > maxY) maxY = sy
  }
  if (!anyInFront) return null
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}
