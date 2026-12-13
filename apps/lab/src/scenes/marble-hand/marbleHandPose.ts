// Marble-hand support — the outer vertices that keep stone above paper.
//
// The law: a linear transform reaches its lowest point on the convex hull.
// The 2026-08-30 orientation panel allows complete turns, so a fixed lift
// can put the wrist through the page even though the default pose clears it.
// Build the hull once; test its support points as the pose changes.
//
// Ownership: the asset supplies anatomy. This module supplies the exact
// support height; the scene keeps the fingertip on its screen coordinate.

import { Vector3, type BufferGeometry, type Matrix4 } from 'three'
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js'

export function buildMarbleHandSupport(geometry: BufferGeometry): readonly Vector3[] {
  const positions = geometry.getAttribute('position')
  const points: Vector3[] = []
  const seen = new Set<string>()
  for (let index = 0; index < positions.count; index++) {
    const point = new Vector3().fromBufferAttribute(positions, index)
    const key = `${point.x},${point.y},${point.z}`
    if (seen.has(key)) continue
    seen.add(key)
    points.push(point)
  }
  const hull = new ConvexHull().setFromPoints(points)
  const support = new Set<Vector3>()
  for (const face of hull.faces) {
    let edge = face.edge
    do {
      support.add(edge.head().point)
      edge = edge.next
    } while (edge !== face.edge)
  }
  if (support.size === 0) throw new Error('The marble hand has no three-dimensional support hull.')
  return [...support]
}

export function minimumMarbleHandZ(support: readonly Vector3[], transform: Matrix4): number {
  const elements = transform.elements
  let minimum = Infinity
  for (const point of support) {
    minimum = Math.min(minimum,
      elements[2] * point.x + elements[6] * point.y + elements[10] * point.z + elements[14])
  }
  return minimum
}

export function marbleHandSafeHeight(
  support: readonly Vector3[],
  transform: Matrix4,
  requested: number,
): number {
  // One CSS pixel separates the two surfaces at arbitrary panel angles.
  // The reviewed defaults already clear this floor, so the guard leaves
  // their requested hover and press heights unchanged.
  return Math.max(requested, 1 - minimumMarbleHandZ(support, transform))
}

export const FOV = 42
export const PAGE_SHADOW_OPACITY = 0.28
export const TAP_FADE_IN_MS = 300
export const TAP_FADE_OUT_MS = 120

/** Where the parked hand rests, in canvas px. */
export function parkedPoint(width: number, height: number) {
  const mobilePreview = width <= 700
  return {
    x: mobilePreview ? width * 0.4 : Math.min(width * 0.48, width - 520),
    // Short in-app panes leave only the upper 40% above the mobile panel.
    // Keep the parked fragment's wrist in that space, not behind the controls.
    y: mobilePreview ? Math.max(20, Math.min(height * 0.2, height * 0.4 - 140)) : height * 0.4,
  }
}

/** Whether a press at client (x, y) lands on visible text — starting a selection pinch. */
export function pressOnText(x: number, y: number): boolean {
  const caret = document.caretPositionFromPoint?.(x, y)
  const node = caret?.offsetNode
  return node?.nodeType === Node.TEXT_NODE && /\S/.test(node.textContent ?? '')
}

/** The pointer's move since `last`, which then takes the new point. A `last`
 *  still holding NaN is the first point, which makes no move. */
export function stepPointer(last: { x: number; y: number }, x: number, y: number) {
  const first = Number.isNaN(last.x)
  const step = { dx: first ? 0 : x - last.x, dy: first ? 0 : y - last.y }
  last.x = x
  last.y = y
  return step
}

export interface MarbleHandPoseAngles {
  rx: number
  ry: number
  rz: number
  z: number
}

// Within these the damped pose lands on its target and the overlay stops
// asking for frames. 1e-5 rad moves a point 1000 px from its pivot by 0.01 px,
// and 0.01 px of lift is under any device pixel, so the landing cannot be seen.
const POSE_REST_RAD = 1e-5
const POSE_REST_PX = 0.01

/**
 * Lands the damped pose exactly on its target once the pointer has stopped
 * and the remaining distance is below a device pixel. Returns whether it did:
 * a damp only approaches its target, so without the landing the hand would
 * never rest and the overlay would draw forever.
 */
export function settleMarbleHandPose(
  pose: MarbleHandPoseAngles,
  target: MarbleHandPoseAngles,
  moved: boolean,
): boolean {
  const turn = Math.abs(target.rx - pose.rx) + Math.abs(target.ry - pose.ry) + Math.abs(target.rz - pose.rz)
  const resting = !moved && turn <= POSE_REST_RAD && Math.abs(target.z - pose.z) <= POSE_REST_PX
  if (resting) Object.assign(pose, target)
  return resting
}
