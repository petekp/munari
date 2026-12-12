// The gallery camera — one world unit is one CSS pixel, and a client point
// maps into the scene through R3F's measured canvas size.
//
// The fov is fitted to the canvas height so a mesh sized in CSS pixels draws
// at its DOM size; the stage group is placed with `screenToPlane`, which
// subtracts the canvas's left and top (decisions.md #121).

import { useEffect, type ReactNode } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { cameraDistance, screenToPlane } from '@petepetrash/munari/advanced'

export const FOV = 42

export function PixelPerfect() {
  // SAFETY: r3f types the store's camera as the base class and hands back a
  // PerspectiveCamera unless the Canvas asks for `orthographic`, which this
  // one does not — fitting the frustum to the viewport is what makes a CSS
  // pixel a world unit, and orthographic has no fov to fit.
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  useEffect(() => {
    camera.fov = FOV
    camera.position.set(0, 0, cameraDistance(size.height, FOV))
    camera.near = 1
    camera.far = camera.position.z * 3
    camera.updateProjectionMatrix()
  }, [camera, size.height])
  return null
}

// The holder's centre in the canvas's scene, mapped through R3F's `size`, which
// R3F measures again on resize and scroll but not when the canvas moves otherwise.
export function StageGroup({ centerX, centerY, children }: { centerX: number; centerY: number; children: ReactNode }) {
  const size = useThree((s) => s.size)
  const viewport = { left: size.left, top: size.top, width: size.width, height: size.height, cameraZ: cameraDistance(size.height, FOV) }
  const at = screenToPlane(centerX, centerY, viewport, 0, new THREE.Vector3())
  return <group position={at}>{children}</group>
}
