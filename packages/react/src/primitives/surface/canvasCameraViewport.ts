// Canvas camera viewport — the root binding's reading of a canvas viewport
// from the three.js camera its scene draws with.
//
// The law: `cameraZ` calibrates for the camera's field of view. A
// perspective camera gives its effective one; an orthographic camera is the
// eye at an infinite distance, a field of view of 0 (`planeScale`). Any other
// projection has no calibrated distance, so it reads null.
//
// Ownership: `SurfaceCanvas.tsx`'s bridge supplies the live renderer and
// camera; `canvasViewport.ts` reads the rect.

import { OrthographicCamera, PerspectiveCamera, type Camera } from 'three'
import { measureCanvasViewport, type CanvasViewport } from './canvasViewport'

function calibratedFov(camera: Camera): number | null {
  if (camera instanceof OrthographicCamera) return 0
  if (!(camera instanceof PerspectiveCamera)) return null
  const fov = camera.getEffectiveFOV()
  return fov > 0 && fov < 180 ? fov : null
}

export function measureCameraViewport(canvas: HTMLCanvasElement, camera: Camera, dpr: number): CanvasViewport | null {
  const fov = calibratedFov(camera)
  return fov === null ? null : measureCanvasViewport(canvas, fov, dpr)
}
