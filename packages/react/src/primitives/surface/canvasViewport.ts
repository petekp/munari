// Canvas viewport — a mounted canvas's client rect, backing pixels per CSS
// pixel and calibrated camera distance, read from the canvas element when
// asked, for both bindings.
//
// The law: a pointer handler maps a client point against where the canvas
// stands now. A rect kept from the last draw or scroll goes stale when an idle
// canvas moves with no scroll, resize or draw to report it, such as a layout
// shift above an in-flow canvas. Measured 2026-12-12 (m2, headless Chrome,
// DPR 2, gate:gpu's canvas viewport case): with /gpu's viewport cached at its
// last sync, an idle canvas moved 40,80 px by a margin change still read
// left 60 five frames later while it stood at 100; the root binding's R3F
// `size` read the same stale 60.
//
// Ownership: each binding's `getCanvasViewport` finds the canvas by name and
// supplies its camera's field of view and its pixel ratio; this module reads
// the rect.

import { cameraDistance, type CameraViewport } from '@munari/core'

/**
 * The vertical field of view, in degrees, a `SurfaceCanvas` starts with on
 * both bindings, so a finish reflects the same view on either (decisions.md
 * #79). It is the angle most lab scenes use. By eye, unmeasured.
 */
export const DEFAULT_CANVAS_FOV = 42

/**
 * A canvas's client rect, its pixel ratio, and the camera distance at which one
 * unit at z = 0 is one CSS px. Pass it to `screenToPlane` to map a client point
 * into the scene. It assumes no rotated or skewed ancestor. `cameraZ` is
 * infinite for an orthographic camera.
 */
export interface CanvasViewport extends CameraViewport {
  readonly dpr: number
}

/**
 * Reads `canvas`'s client rect now, for a camera with a vertical field of
 * view of `fovDeg` (0 for an orthographic camera). Null while the canvas has
 * no area, where no client point maps into it. It places the camera over the
 * canvas's centre; a binding whose camera stands elsewhere writes that place in.
 */
export function measureCanvasViewport(canvas: Element, fovDeg: number, dpr: number): CanvasViewport | null {
  const { left, top, width, height } = canvas.getBoundingClientRect()
  if (!(width > 0 && height > 0)) return null
  return { left, top, width, height, dpr, cameraX: 0, cameraY: 0, cameraZ: cameraDistance(height, fovDeg) }
}
