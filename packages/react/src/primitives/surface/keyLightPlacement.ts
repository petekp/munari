// Key light placement — where a canvas's key light stands in its scene.
//
// The law: the key is given in client CSS px over the page plane, so its
// place depends on the canvas's box, the camera and the depth of the mesh it
// lights. Everything lit by one key asks here, so a finish and an edge light
// on the same card see the light in the same place.
//
// Ownership: finishRig.tsx turns the placement into lights, and
// SurfaceEdgeLightMeshes.tsx reads the point under the key on a card. Both
// load on demand and share this module.

import * as THREE from 'three'

import { notePlaceRead } from './canvasScroll'
import type { SurfaceRenderFrame } from './surfaceFrame'
import { isSurfaceLight, KEY_HEIGHT_PX, KEY_REST_Y, type KeyLight, type SurfaceLight } from './surfaceLight'

export function keyOf(key: SurfaceLight | KeyLight): KeyLight {
  if (!isSurfaceLight(key)) return key
  const { x, y, size, ...rest } = key.get()
  return { ...rest, x: x ?? undefined, y: y ?? undefined, size: size ?? undefined }
}

export interface KeyPlacement {
  /** World space, as are the camera's axes below. */
  readonly position: THREE.Vector3
  readonly right: THREE.Vector3
  readonly up: THREE.Vector3
  readonly forward: THREE.Vector3
  readonly worldPerCss: number
}

const position = new THREE.Vector3()
const right = new THREE.Vector3()
const up = new THREE.Vector3()
const forward = new THREE.Vector3()
const toMesh = new THREE.Vector3()
const cameraPosition = new THREE.Vector3()

/** The key's place over `frame`'s mesh, in vectors the next call reuses; null while the canvas has no height. */
export function placeKeyLight(frame: SurfaceRenderFrame, camera: THREE.PerspectiveCamera, key: KeyLight): KeyPlacement | null {
  const rect = frame.canvas.getBoundingClientRect()
  notePlaceRead(frame.canvas)
  if (rect.height <= 0) return null
  camera.matrixWorld.extractBasis(right, up, forward)
  forward.negate()
  camera.getWorldPosition(cameraPosition)
  frame.mesh.getWorldPosition(toMesh).sub(cameraPosition)
  const depth = toMesh.dot(forward)
  const worldPerCss = (2 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / rect.height
  const x = ((key.x ?? window.innerWidth / 2) - rect.left - rect.width / 2) * worldPerCss
  const y = (rect.height / 2 - ((key.y ?? window.innerHeight * KEY_REST_Y) - rect.top)) * worldPerCss
  const height = (key.z ?? KEY_HEIGHT_PX) * worldPerCss
  position.copy(cameraPosition).addScaledVector(forward, depth - height).addScaledVector(right, x).addScaledVector(up, y)
  return { position, right, up, forward, worldPerCss }
}
