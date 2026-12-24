// Surface input tracking — the document listeners every three.js presenter
// shares, and where this presenter draws its content.
//
// The law: core counts the references, so one set of listeners serves every
// Surface on the page. A key can open the picker of a select in any of them,
// and only the presenter knows where its mesh shows that select.
//
// Ownership: core owns the listeners and moves the parked host
// (packages/core/src/pointer/selectPicker.ts). This module reads the mesh and
// the camera, and writes nothing.

import { useEffect, type RefObject } from 'react'
import type { RootState } from '@react-three/fiber'
import * as THREE from 'three'
import { trackDrag, trackFocusModality, trackPointerPlace, trackWheel } from '@munari/core'
import { useLatest } from '../useLatest'
import { drawnCentreOn } from './drawnCentre'
import type { SurfaceSourceRuntime } from './surfaceSourceRuntime'

/** Where the user sees the centre of `element` on the mesh that draws `root`, or null when the mesh is hidden. */
export function meshDrawnCentre(
  element: Element,
  root: Element,
  mesh: THREE.Mesh | null,
  canvas: HTMLCanvasElement,
  camera: THREE.Camera,
): { x: number; y: number } | null {
  if (!mesh) return null
  for (let object: THREE.Object3D | null = mesh; object; object = object.parent) if (!object.visible) return null
  const position = mesh.geometry.getAttribute('position')
  const uv = mesh.geometry.getAttribute('uv')
  if (!position || !uv) return null
  camera.updateMatrixWorld()
  mesh.updateWorldMatrix(true, false)
  const clipFromMesh = new THREE.Matrix4()
    .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    .multiply(mesh.matrixWorld)
  const drawn = { positions: position.array, uvs: uv.array, indices: mesh.geometry.getIndex()?.array ?? null }
  return drawnCentreOn(drawn, clipFromMesh.elements, canvas, root, element)
}

export function useSurfaceInputTracking(
  runtime: SurfaceSourceRuntime | null,
  meshRef: RefObject<THREE.Mesh | null>,
  get: () => RootState,
) {
  const runtimeRef = useLatest(runtime)
  useEffect(() => trackFocusModality((element, host) => {
    const drawn = runtimeRef.current
    if (drawn?.source.host !== host) return null
    const { gl, camera } = get()
    return meshDrawnCentre(element, drawn.element, meshRef.current, gl.domElement, camera)
  }), [runtimeRef, meshRef, get])
  useEffect(() => trackWheel(), [])
  useEffect(() => trackDrag(), [])
  useEffect(() => trackPointerPlace(), [])
}
