// Logo pixel camera — the perspective camera that makes one world unit one CSS
// pixel at z = 0, with its projection axis through the word.

import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import type * as THREE from 'three'
import { cameraDistance } from '@petepetrash/munari/advanced'
import { FOV } from './logoMotion'

/** 1 world unit = 1 CSS px, same rig as the veil — with the projection
 *  axis through the WORD, not the viewport center.
 *
 *  The camera sits over the word's center and setViewOffset slides the
 *  image back, so every world point still lands on its own CSS pixel at
 *  z = 0. What moves is the vanishing point: a letter's depth bob now
 *  displaces it laterally in proportion to its distance from the word's
 *  center, not from mid-screen. The fault, 2026-09-01: the nav wordmark
 *  sits ~640 px off the viewport axis of its full-viewport canvas, and
 *  there the ±26 px z bob leveraged into ~±15 px of sideways wander per
 *  letter — the word looked like it was flying apart while the same
 *  knobs read as a calm breath on the centered bench. */
export function PixelCam({ center }: { center: { x: number; y: number } }) {
  // SAFETY: r3f types the store's camera as the base class and hands back a
  // PerspectiveCamera unless the Canvas asks for `orthographic`. This one
  // does not, and could not: fitting the frustum to the viewport is what
  // makes a CSS pixel a world unit, and orthographic has no fov to fit.
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  useEffect(() => {
    // The word center in world units (origin mid-screen, y up).
    const wx = center.x - size.left - size.width / 2
    const wy = size.height / 2 - (center.y - size.top)
    camera.fov = FOV
    camera.position.set(wx, wy, cameraDistance(size.height, FOV))
    camera.near = 1
    camera.far = camera.position.z * 3
    camera.setViewOffset(size.width, size.height, -wx, wy, size.width, size.height)
    camera.updateProjectionMatrix()
  }, [camera, size.left, size.top, size.width, size.height, center.x, center.y])
  return null
}
