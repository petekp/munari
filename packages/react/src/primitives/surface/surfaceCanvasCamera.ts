// Surface canvas camera — the `camera` option a three.js SurfaceCanvas hands
// to Fiber.
//
// The law: a perspective camera with no `fov` of its own starts at
// DEFAULT_CANVAS_FOV, where Fiber's starts at 75. Reflections depend on the
// angle, so 75 here and 42 on /gpu showed one `lighting.panel` as two
// different highlights (decisions.md #79).
//
// Ownership: this module fills in the angle. Fiber creates the camera and
// keeps every other option, and an app's own camera object, as given.

import type { CanvasProps } from '@react-three/fiber'
import { DEFAULT_CANVAS_FOV } from './canvasViewport'

type CameraOption = CanvasProps['camera']

export function surfaceCanvasCamera(camera: CameraOption, orthographic: boolean | undefined): CameraOption {
  const isCameraObject = camera !== undefined && 'isCamera' in camera
  if (orthographic || isCameraObject) return camera
  const { fov = DEFAULT_CANVAS_FOV, ...options } = camera ?? {}
  return { ...options, fov }
}
