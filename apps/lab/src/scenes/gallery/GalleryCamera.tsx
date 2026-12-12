// The gallery camera — one world unit is one CSS pixel, and a client point
// maps into the scene through the canvas's rect read each frame.
//
// The fov is fitted to the canvas height so a mesh sized in CSS pixels draws
// at its DOM size; the stage group is placed with `screenToPlane`, which
// subtracts the canvas's left and top (decisions.md #121). The rect comes
// from `getCanvasViewport`, since R3F's `size` keeps the left and top of its
// last resize or scroll.

import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { getCanvasViewport, useCanvasFrame } from '@petepetrash/munari'
import { cameraDistance, screenToPlane } from '@petepetrash/munari/advanced'

export const FOV = 42
export const GALLERY_CANVAS_ID = 'gallery'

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

// The holder's centre in the canvas's scene, mapped through the canvas's rect
// as it stands in each frame.
export function StageGroup({ centerX, centerY, children }: { centerX: number; centerY: number; children: ReactNode }) {
  const group = useRef<THREE.Group>(null)
  const invalidate = useThree((s) => s.invalidate)
  useCanvasFrame(() => {
    const view = getCanvasViewport(GALLERY_CANVAS_ID)
    if (!group.current || !view) return
    screenToPlane(centerX, centerY, view, 0, group.current.position)
  })
  // A demand canvas draws only when asked, and a new centre changes no prop R3F sees.
  useLayoutEffect(() => invalidate(), [invalidate, centerX, centerY])
  return <group ref={group}>{children}</group>
}
