// Pixel camera — one world unit is one CSS pixel on the z = 0 plane, so a
// mesh sized in CSS pixels draws at its DOM size.
import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import type * as THREE from 'three'
import { cameraDistance } from '@petepetrash/munari/advanced'

export function PixelPerfect({ fov }: { readonly fov: number }) {
  // SAFETY: r3f types the store's camera as the base class and hands back a
  // PerspectiveCamera unless the Canvas asks for `orthographic`, which no
  // caller does — fitting the frustum to the viewport is what makes a CSS
  // pixel a world unit, and orthographic has no fov to fit.
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  useEffect(() => {
    camera.fov = fov
    camera.position.set(0, 0, cameraDistance(size.height, fov))
    camera.near = 1
    camera.far = camera.position.z * 3
    camera.updateProjectionMatrix()
  }, [camera, size.height, fov])
  return null
}
