// The calibration, and the one place that is allowed to know it.
//
// The premise: one world unit is one CSS pixel, which is true on
// EXACTLY ONE PLANE: z = 0. Every other plane is magnified by
// perspective, and forgetting that is how a drag stops tracking the
// hand. Vector parameters are structural so THREE.Vector3 passes
// through unchanged (decisions.md #4).

import type { Vec3Like } from '../math/vec3'

/**
 * The canvas a camera draws into: its client rect, and the camera distance
 * that makes z = 0 that rect pixel for pixel (`cameraDistance` of its
 * height). The scene's origin is the centre of this rect, which is the
 * viewport's centre only when the canvas covers the viewport (decisions.md #121).
 *
 * The camera looks straight at the page from `cameraX`, `cameraY`, in scene
 * units from that origin, y up. Where it stands changes nothing on z = 0. Off
 * that plane it decides which way a raised point leans (decisions.md #151).
 */
export interface CameraViewport {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly cameraX: number
  readonly cameraY: number
  readonly cameraZ: number
}

/**
 * How far back the camera has to sit for the plane z = 0 to be the
 * viewport, pixel for pixel. Half the viewport height subtends half
 * the vertical fov.
 */
export function cameraDistance(viewportHeight: number, fovDeg: number): number {
  return viewportHeight / 2 / Math.tan((fovDeg * Math.PI) / 360)
}

/**
 * How much bigger something on the plane `z` appears than the same
 * thing on z = 0. Similar triangles from the eye: 1 at z = 0, > 1
 * nearer, < 1 further. An orthographic camera is the eye at an infinite
 * distance (`cameraDistance` of a zero field of view), where every plane
 * is 1; the ratio itself would be ∞/∞.
 */
export function planeScale(camZ: number, z: number): number {
  if (camZ === Number.POSITIVE_INFINITY) return 1
  return camZ / (camZ - z)
}

/**
 * Backing texels per CSS px that make a plane at z texel-for-pixel
 * with the display: exactly dpr × planeScale — no more (wasted
 * upload), no less (soup). "Born at the display's density" is this
 * identity at z = 0. A consumer can evaluate the same identity at any
 * target plane.
 */
export function texelDemand(dpr: number, camZ: number, z: number): number {
  return dpr * planeScale(camZ, z)
}

/** `at` with its distance from the camera's line of sight scaled by `k`. Exact at `k` = 1, so z = 0 maps the same from every camera. */
function towardCamera(at: number, camera: number, k: number): number {
  return at * k + camera * (1 - k)
}

/**
 * The world point on the plane `z` that the cursor is pointing AT —
 * i.e. the point whose projection lands exactly under the cursor.
 *
 * This is "intersect the ray with the drag plane, never take the hit
 * point" in its cheapest possible form. Because the
 * camera is calibrated and looking down −z, the ray intersection is a
 * single division: a client offset from the canvas centre is a z = 0
 * world offset by construction, and on any other plane its distance from
 * the camera's line of sight shrinks by the same similar-triangle ratio
 * that makes things on that plane look bigger.
 *
 * Using the z = 0 mapping for an object on another plane creates a gain
 * error, not an offset. The object then moves faster or slower than the
 * pointer, and the error grows with distance from the camera's line of sight.
 */
export function screenToPlane<V extends Vec3Like>(
  clientX: number,
  clientY: number,
  viewport: CameraViewport,
  z: number,
  out: V,
): V {
  const k = 1 / planeScale(viewport.cameraZ, z)
  out.set(
    towardCamera(clientX - viewport.left - viewport.width / 2, viewport.cameraX, k),
    towardCamera(viewport.top + viewport.height / 2 - clientY, viewport.cameraY, k),
    z,
  )
  return out
}

/** The client point that the world point `p` projects to: the inverse of `screenToPlane` on `p`'s own plane. */
export function planeToScreen(p: { readonly x: number; readonly y: number; readonly z: number }, viewport: CameraViewport) {
  const s = planeScale(viewport.cameraZ, p.z)
  return {
    x: viewport.left + viewport.width / 2 + towardCamera(p.x, viewport.cameraX, s),
    y: viewport.top + viewport.height / 2 - towardCamera(p.y, viewport.cameraY, s),
  }
}

/**
 * Move a world point onto the plane `z` along its own line of sight:
 * the carried point projects to exactly the same screen position as
 * the original. Similar triangles once more — its distance from the
 * camera's line of sight scales by the ratio of the two magnifications.
 *
 * This lets a consumer move an anchor to a new depth without changing its
 * screen position. It is useful when a texture is prepared for one plane
 * but its anchor was captured on another; leaving the anchor on the wrong
 * plane would keep the texture minified or magnified.
 */
export function carryToPlane<V extends Vec3Like>(p: V, viewport: CameraViewport, z: number): V {
  const k = planeScale(viewport.cameraZ, p.z) / planeScale(viewport.cameraZ, z)
  p.x = towardCamera(p.x, viewport.cameraX, k)
  p.y = towardCamera(p.y, viewport.cameraY, k)
  p.z = z
  return p
}
