// Canvas camera — where a `/gpu` canvas's camera stands, and which draws its
// place changes.
//
// The law: the camera stands over the middle of the window, held to the host's
// ends as if the page stopped there. A canvas that fits in the window keeps it
// over its own middle. The camera then moves with the scroll and never with
// the canvas's window onto its host (scrollWindow.ts).
//
// The fault: the camera stood over the middle of the canvas, and a tall
// canvas moves in jumps while the page scrolls. A card 60 px above the page
// jumped about 5 px each time, and a reflection on Lacquer up to 8.7 px
// between two steps of a 10 px scroll (M5, headless Chrome at 2x, 2026-12-27).
//
// What lies on the page's plane draws the same from every camera, so only a
// draw off that plane, or one that reflects, needs a new frame when it moves.
//
// Ownership: `gpuEngine.ts` places the camera with each sync, and
// `surfaceTick.ts` asks which draws depend on it.

import { mat4FromPositionEulerScale, mat4Invert, mat4Multiply, mat4PerspectiveZeroToOne } from './math'
import type { ViewportState } from './host'
import type { CanvasScrollState } from './scrollWindow'
import type { SurfacePose } from './surfaceDom'
import type { SurfaceMaterialPresentation } from './surfaceMaterialSlot'
import type { GpuGeometry, GpuMaterial } from './webgpu'

interface HostBox { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

// The slack in which computeScrollWindow counts a host as fitting the window.
const FITS_SLACK_PX = 1

/** Along one axis, from the canvas's middle to the camera's place, for a host of `length` from `start` in a window `shown` long. */
function alongAxis(start: number, length: number, shown: number, canvasMiddle: number): number {
  if (length <= shown + FITS_SLACK_PX) return 0
  const nearest = start + shown / 2
  const farthest = start + length - shown / 2
  return Math.min(Math.max(shown / 2, nearest), farthest) - canvasMiddle
}

/**
 * Stands the camera of `viewport`'s canvas over the part of its host the window shows. Until the
 * next draw, the canvas shows what the last draw's camera saw, so the camera waits for that draw.
 * After a frame that shows nothing of the camera's place, it follows the scroll at once.
 * True when the camera waits for a draw to move.
 */
export function placeCamera(viewport: ViewportState, host: HostBox, scroll: CanvasScrollState, drawing: boolean): boolean {
  const cameraX = alongAxis(host.left, host.width, window.innerWidth, viewport.left + viewport.width / 2)
  const cameraY = 0 - alongAxis(host.top, host.height, window.innerHeight, viewport.top + viewport.height / 2)
  const waits = !drawing && scroll.appliedWindow !== null && scroll.shows.camera
  const moved = cameraX !== viewport.cameraX || cameraY !== viewport.cameraY
  if (!waits) {
    viewport.cameraX = cameraX
    viewport.cameraY = cameraY
  }
  writeCameraMatrices(viewport)
  return waits && moved
}

/** The frame of `viewport`'s camera stays the canvas wherever the camera stands. */
function writeCameraMatrices(viewport: ViewportState): void {
  const { width, height, fov, cameraX, cameraY, cameraZ } = viewport
  const proj = mat4PerspectiveZeroToOne(fov, width / height, 1, cameraZ * 3, viewport.proj)
  proj[8] = (-2 * cameraX) / width
  proj[9] = (-2 * cameraY) / height
  const view = mat4FromPositionEulerScale(-cameraX, -cameraY, -cameraZ, 0, 0, 0, 1, 1, 1, viewport.view)
  mat4Multiply(proj, view, viewport.viewProj)
  mat4Invert(viewport.viewProj, viewport.invViewProj)
}

/**
 * Whether a Surface looks different from another place of the camera: it leaves the page's plane, or its
 * material reads where the camera stands. Without the compiler's flag it counts as reading it.
 */
export function showsCameraPlace(pose: SurfacePose, geometry: GpuGeometry, material: GpuMaterial, shown: SurfaceMaterialPresentation['shown']): boolean {
  const onPagePlane = pose.z === 0 && !pose.rx && !pose.ry && !geometry.deformed && !material.deformsVertices
  if (!onPagePlane || shown.kind === 'finish') return true
  return shown.kind === 'custom' && shown.material.readsCameraPosition !== false
}

/** Whether a material shows where the key light stands. Without the compiler's flag it counts as showing it. */
export function showsKeyLight(shown: SurfaceMaterialPresentation['shown']): boolean {
  return shown.kind === 'finish' || (shown.kind === 'custom' && shown.material.readsKeyLightPosition !== false)
}
