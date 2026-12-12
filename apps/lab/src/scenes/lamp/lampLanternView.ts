// The lantern's page placement — the camera that maps the page plane onto CSS pixels, and the margins that keep the dragged lantern on screen.

import * as THREE from 'three'
import { type LampLantern } from './lampLantern'

// Camera-to-page-plane distance for the lantern's perspective camera, CSS
// px. A camera bore-sighted straight down the lantern's own height axis
// (which any position on this z=0-mapped plane necessarily is) shows no
// side profile near viewport center regardless of distance — tried at 1100
// and 750, both read as a blob or a leaning dumbbell rather than a lantern
// (2026-08-31/09-01 captures). The fixed 3/4 tilt on the model itself (see
// LANTERN_TILT_DEG in lampLantern.ts) is what makes the form legible now;
// this distance only needs to keep the *residual* positional parallax
// subtle — at 1400 an anchor near a viewport edge leans at most ~25deg off
// the center-anchor pose, reading as "photographed from slightly off-axis"
// rather than distorting the model.
const LANTERN_CAMERA_DISTANCE = 1400
// Extra clearance beyond the lantern's own measured on-screen reach (see
// measureLanternMargins) — keeps the drag handle's hover/active affordance
// clear of the edge too, not just the model's own silhouette.
const MARGIN_BUFFER = 24

export interface Point {
  x: number
  y: number
}

// A PerspectiveCamera sitting at (w/2, h/2, D) looking straight down -Z at
// the page plane, with fov = 2*atan(h/(2D)), maps that z=0 plane 1:1 onto
// CSS pixels — so the lantern's base (which rests at z=0) always renders
// exactly at its anchor point regardless of camera distance, while
// everything above the base leans with real perspective as the anchor
// nears a viewport edge.
export function fitLanternCamera(camera: THREE.PerspectiveCamera, width: number, height: number) {
  camera.aspect = width / height
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(height / (2 * LANTERN_CAMERA_DISTANCE)))
  camera.position.set(width / 2, height / 2, LANTERN_CAMERA_DISTANCE)
  camera.up.set(0, 1, 0)
  camera.lookAt(width / 2, height / 2, 0)
  camera.updateProjectionMatrix()
}

export interface LanternMargins {
  readonly top: number
  readonly side: number
}

// Derives the drag-clamp margins from an actual projection of the model's
// tallest point rather than a guessed pixel budget, so a future change to
// LANTERN_TILT_DEG or LANTERN_CAMERA_DISTANCE can't silently reopen the
// clipping this was built to prevent (2026-09-01). Parks the group at world
// (0, height, 0) — CSS (0, 0), the viewport's own top-left corner and the
// worst case for both axes at once — projects the handle-top marker, and
// reads off how far it lands beyond that corner in each direction. Mutates
// and leaves lantern.group.position; every caller re-sets it before the
// next render, so this never reaches the screen.
export function measureLanternMargins(
  lantern: LampLantern,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): LanternMargins {
  lantern.group.position.set(0, height, 0)
  const top = lantern.getTopWorldPosition(new THREE.Vector3())
  top.project(camera)
  const topCssX = (top.x * 0.5 + 0.5) * width
  const topCssY = (1 - (top.y * 0.5 + 0.5)) * height
  return {
    top: Math.max(0, -topCssY) + MARGIN_BUFFER,
    side: Math.max(0, -topCssX) + MARGIN_BUFFER,
  }
}

export function clampToViewport(point: Point, margins: LanternMargins): Point {
  // oxlint-disable-next-line lab-scenes/no-window-size -- the lantern is dragged inside the window; its fixture is `position: fixed`
  const maxX = Math.max(margins.side, window.innerWidth - margins.side)
  // oxlint-disable-next-line lab-scenes/no-window-size -- the lantern is dragged inside the window; its fixture is `position: fixed`
  const maxY = Math.max(margins.top, window.innerHeight - margins.side)
  return {
    x: Math.min(Math.max(point.x, margins.side), maxX),
    y: Math.min(Math.max(point.y, margins.top), maxY),
  }
}
